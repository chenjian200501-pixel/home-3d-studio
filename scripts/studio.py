"""Upload three local evidence types, derive a private job, build an offline model."""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path
import re
import secrets
import shutil
import subprocess
import threading
import webbrowser
from zipfile import ZipFile, ZIP_DEFLATED

from flask import Flask, abort, jsonify, request, send_file
from werkzeug.serving import make_server

from floor import analyze_floor
from media import analyze_video, analyze_style
from furnish import make_plan

BASE = Path(__file__).resolve().parent.parent
TOOLS = BASE/'tools'
JOBS = BASE/'private'/'jobs'
LOCK = threading.Lock()
MB = 1024 * 1024
IMAGES = {'.jpg','.jpeg','.png','.webp'}
FORMATS = {'floor': (IMAGES|{'.pdf'},60), 'video': ({'.mp4','.mov','.webm','.mkv','.avi','.m4v'},600),
           'reference': (IMAGES,20)}
FILES = {'model.glb':'build/model.glb','index.html':'build/index.html','points.csv':'build/points.csv',
         'plan.json':'plan.json','project.zip':'project.zip','floor-preview.jpg':'floor-preview.jpg',
         'video-preview.jpg':'video-preview.jpg','report.json':'report.json'}
PHASES = ['检查文件','识别墙线与尺寸','筛选实拍画面','提取材质色板','布置家具与照明','检查并构建三维模型','完成']


def read(p):
    return json.loads(p.read_text(encoding='utf-8'))


def write(p, obj):
    temp = p.with_suffix('.tmp')
    temp.write_text(json.dumps(obj,ensure_ascii=False,indent=2,allow_nan=False),encoding='utf-8')
    temp.replace(p)


def options(data):
    def num(field,lo,hi,default=None):
        raw = data.get(field)
        if raw is None or raw=='': return default
        if not re.fullmatch('[0-9]{1,6}',str(raw)) or not lo<=int(raw)<=hi:
            raise ValueError(f'{field} 请填写 {lo} 至 {hi} 范围内的整数。')
        return int(raw)
    names=data.get('names') or ''
    if not isinstance(names,str) or len(names)>500: raise ValueError('房间名称太长。')
    names=[n.strip() for n in re.split('[,，、]',names) if n.strip()]
    if any(not re.fullmatch(r'[\w ·（）()\-]{1,22}',n) or n.startswith('-') for n in names):
        raise ValueError('房名请用汉字、字母或数字，按编号用逗号分隔。')
    return dict(width=num('width',500,100000),height=num('height',500,100000),
                ceiling=num('ceiling',1900,6000,2700),page=num('page',1,100000,1),room_names=names or None)


def new_job():
    for path in [BASE/'private',JOBS]:
        if path.is_symlink(): raise ValueError('请使用工程内的真实私密目录。')
        path.mkdir(exist_ok=True,mode=0o700)
    job=JOBS/secrets.token_hex(12)
    job.mkdir(mode=0o700)
    write(job/'status.json',dict(stage=0,message=PHASES[0]))
    return job


def regular(file):
    """Reject links, including linked parent directories within the project."""
    try:
        return file.is_file() and file.resolve()==BASE.resolve()/file.relative_to(BASE)
    except (ValueError,RuntimeError,OSError):
        return False


def get_job(uid):
    if not re.fullmatch('[0-9a-f]{24}',str(uid)): abort(404)
    job=JOBS/uid
    if not regular(job/'status.json'): abort(404)
    return job


def inputs(job,files):
    source=job/'source'
    source.mkdir(mode=0o700)
    out={}
    for field,(exts,limit) in FORMATS.items():
        rows=files.get(field,[])
        if not rows or len(rows)>(8 if field=='reference' else 1):
            raise ValueError('请提供一张户型图、一段视频和 1 至 8 张参考图。')
        out[field]=[]
        for i,entry in enumerate(rows):
            # Never use a client-provided name as a destination.
            suffix=Path(entry.filename if hasattr(entry,'filename') else entry).suffix.lower()
            if suffix not in exts: raise ValueError('文件格式不支持，请检查图片、PDF 和视频的扩展名。')
            target=source/(field+str(i)+suffix)
            if hasattr(entry,'save'):entry.save(target)
            else:
                path=Path(entry).expanduser()
                if not path.is_file() or str(path).startswith(('//',chr(92)*2)): raise ValueError('请选择本机普通文件。')
                shutil.copyfile(path,target)
            if not 0<target.stat().st_size<=limit*MB: raise ValueError(f'{field} 为空或超过 {limit} MB。')
            out[field].append(target)
    return out


def export(job):
    # Use an explicit allowlist. Do not export previews, user media, or local paths.
    files=['build.mjs','geometry.mjs','viewer.mjs','check.mjs','template.html','package.json',
           'package-lock.json','.gitignore','tools/share.mjs','tools/release.py','tools/smoke.mjs','tools/evidence.py']
    entries=[(BASE/k,k) for k in files]+[(job/k,k) for k in
                ('plan.json','build/model.glb','build/points.csv','build/index.html')]
    dest=job/'project.zip'
    if dest.is_symlink() or any(not regular(path) for path,_ in entries):
        raise ValueError('工程文件缺失或存在链接文件。')
    with ZipFile(dest,'w',compression=ZIP_DEFLATED) as z:
        z.writestr('home/private/','')
        for path,name in entries:
            z.write(path,'home/'+name)


def refine(previous,job,opt):
    if any(not regular(previous/k) for k in ('report.json','floor-preview.jpg','video-preview.jpg')):
        raise ValueError('复核资料缺失，请重新选择文件。')
    info=read(previous/'report.json')
    floor=info['floor']
    if not opt['width'] or not opt['height']:raise ValueError('复核时请填写总宽和进深。')
    sx,sy=opt['width']/floor['width'],opt['height']/floor['height']
    def scale(row):
        x,y,u,v=row[:4]
        return [round(x*sx),round(y*sy),round(u*sx),round(v*sy)]
    floor['rooms']=[scale(q) for q in floor['rooms']]
    floor['walls']=[scale(q)+[max(1,round(q[4]*(sx if q[0]==q[2] else sy)))] for q in floor['walls']]
    if sx!=1 or sy!=1:
        floor.update(width=opt['width'],height=opt['height'],scale='manual',
                     warnings=['已按复核尺寸缩放，原始识别图仅用于核对相对位置。'])
        if abs(sx/sy-1)>.08:floor['warnings'].append('宽深比变化超过 8%，请确认是否误填了室内净尺寸。')
    opt['page']=info.get('page',1)
    for name in ('floor-preview.jpg','video-preview.jpg'):
        shutil.copyfile(previous/name,job/name)
    return floor,info['video'],info['style']


def generate(job,opt,files=None,previous=None):
    def progress(n,**extra):
        write(job/'status.json',dict(stage=n,message=PHASES[n],**extra))
    try:
        if previous:
            floor,video,style=refine(previous,job,opt)
        else:
            progress(1)
            try:
                floor=analyze_floor(files['floor'][0],job,width=opt['width'],height=opt['height'],page=opt['page'])
            except ValueError as exc:
                if files['floor'][0].suffix=='.pdf':
                    raise ValueError(f"PDF 第 {opt['page']} 页。{exc} 请选带总尺寸的户型平面图页，避开柜体立面和吊顶图。") from exc
                raise
            progress(2)
            video=analyze_video(files['video'][0],job)
            progress(3)
            style=analyze_style(files['reference'],job)
        progress(4)
        if len(floor['walls'])>600 or len(floor['rooms'])>45:
            raise ValueError('检测到过多墙段或区域，请裁出单层单户图纸后重试。')
        plan=make_plan(floor,video,style,ceiling=opt['ceiling'],room_names=opt['room_names'])
        write(job/'plan.json',plan)
        info=dict(floor=floor,video=video,style=style,ceiling=opt['ceiling'],page=opt['page'],
                  names=[r['name'] for r in plan['rooms']],custom=opt['room_names'] is not None,
                  counts={k:len(plan[k]) for k in ('parts','actions','circuits','stations','outlets')})
        write(job/'report.json',info)
        progress(5)
        result=subprocess.run(['node','build.mjs',job.name],capture_output=True,cwd=BASE,timeout=120)
        if result.returncode:
            (job/'build.log').write_bytes(result.stderr[:4000])
            raise ValueError('三维构建或构件检查没有通过。请核对尺寸和分区，详情见本机任务目录中的 build.log。')
        export(job)
        progress(6,result=info)
        return True
    except Exception as exc:
        message=str(exc) if type(exc) is ValueError else '生成中断，请检查文件、系统依赖和剩余空间。'
        if isinstance(exc,subprocess.TimeoutExpired):message='处理超时，请裁剪图纸或缩短视频后再试。'
        if type(exc) is not ValueError:
            import traceback
            (job/'error.log').write_text(traceback.format_exc(),encoding='utf8')
        write(job/'status.json',dict(stage=-1,message=message))
        return False
    finally:
        shutil.rmtree(job/'source',ignore_errors=True)


def application():
    app=Flask(__name__,static_folder=None)
    app.config.update(MAX_CONTENT_LENGTH=825*MB,MAX_FORM_PARTS=24,MAX_FORM_MEMORY_SIZE=128*1024,
                      TRUSTED_HOSTS=['127.0.0.1','localhost'])
    token=secrets.token_urlsafe(32)

    @app.before_request
    def check():
        if request.remote_addr not in ('127.0.0.1','::1'): abort(403)
        if request.method=='POST':
            if request.headers.get('Origin') not in (None,request.host_url.rstrip('/')):abort(403)
            if request.headers.get('X-Studio')!=token:abort(403)

    @app.after_request
    def protect(response):
        response.headers.update({'Cache-Control':'no-store','Referrer-Policy':'no-referrer',
          'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN',
          'Content-Security-Policy':"default-src 'self'; frame-ancestors 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'"})
        return response

    @app.get('/')
    def homepage():
        return (TOOLS/'ui/index.html').read_text(encoding='utf8').replace('__SESSION__',token)

    @app.get('/ui/<name>')
    def ui(name):
        if name not in ('app.js','style.css'):abort(404)
        return send_file(TOOLS/'ui'/name)

    @app.errorhandler(413)
    def size_limit(exc):
        return jsonify(error='资料总量超出限制，请减小视频或图片后再试。'),413

    @app.get('/job/<uid>')
    def status(uid):
        return jsonify(read(get_job(uid)/'status.json'))

    @app.get('/job/<uid>/<name>')
    def artifact(uid,name):
        job=get_job(uid)
        if name not in FILES or read(job/'status.json')['stage']!=6:abort(404)
        file=job/FILES[name]
        if not regular(file):abort(404)
        return send_file(file,as_attachment=request.args.get('save')=='1',download_name=name)

    @app.post('/jobs')
    def submit():
        if not LOCK.acquire(blocking=False):return jsonify(error='本机有一项任务正在运行，请稍后重试。'),409
        job=None
        queued=False
        try:
            opt=options(request.form)
            previous=get_job(request.form['previous']) if request.form.get('previous') else None
            if previous and read(previous/'status.json')['stage']!=6:abort(404)
            job=new_job()
            files=None
            if not previous:
                data={k:request.files.getlist(k) for k in FORMATS}
                if request.form.get('sample')=='yes':
                    d=TOOLS/'examples'
                    data={'floor':[d/'floor.png'],'video':[d/'tour.mp4'],'reference':[d/'warm.jpg']}
                files=inputs(job,data)
            def execute():
                try:generate(job,opt,files,previous)
                finally:LOCK.release()
            threading.Thread(target=execute,daemon=False).start()
            queued=True
            return jsonify(id=job.name),202
        except ValueError as exc:
            return jsonify(error=str(exc)),400
        finally:
            if not queued:
                if job:shutil.rmtree(job,ignore_errors=True)
                LOCK.release()
    return app


def main():
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    sub=parser.add_subparsers(dest='action',required=True)
    server=sub.add_parser('serve')
    server.add_argument('--port',type=int,default=0)
    server.add_argument('--no-open',action='store_true')
    gen=sub.add_parser('build')
    for key in ('floor','video','reference'):
        gen.add_argument('--'+key,required=True,nargs='+' if key=='reference' else None)
    for key in ('page','width','height','ceiling','names'):gen.add_argument('--'+key)
    args=parser.parse_args()
    if not (TOOLS/'ui/index.html').is_file():parser.error('请从初始化后的工程运行 tools/studio.py。')
    if args.action=='serve':
        http=make_server('127.0.0.1',args.port,application(),threaded=True)
        url='http://127.0.0.1:'+str(http.server_port)+'/'
        print('Home 3D Studio 2.0  '+url,flush=True)
        if not args.no_open:webbrowser.open(url)
        try:http.serve_forever()
        except KeyboardInterrupt:pass
        finally:http.server_close()
    else:
        try:opt=options(vars(args))
        except ValueError as exc:parser.error(str(exc))
        job=new_job()
        try:
            files=inputs(job,dict(floor=[args.floor],video=[args.video],reference=args.reference))
        except (ValueError,OSError) as exc:
            shutil.rmtree(job,ignore_errors=True)
            parser.error(str(exc))
        if not generate(job,opt,files):parser.error(read(job/'status.json')['message']+' '+str(job))
        print(job/'build/index.html')


if __name__=='__main__':
    main()
