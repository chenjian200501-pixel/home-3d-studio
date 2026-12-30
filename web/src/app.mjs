import {readDrawing} from './drawing.mjs';
import {analyzeVideo,analyzeStyle} from './media.mjs';
import {makePlan} from './furnish.mjs';
import {validate} from '../compiled/check.mjs';
const $ = id => document.getElementById(id);
const screens = ['intake','busy','result'];
let current, active=false;
function show(name) {
  for (const id of screens) $(id).hidden = id!==name;
  $('alert').hidden=true;
  window.scrollTo(0,0);
}
function warn(message) {
  $('alert').textContent=message;
  $('alert').hidden=false;
  window.scrollTo(0,0);
}
for (const drop of document.querySelectorAll('.drop')) {
  const input=drop.querySelector('input'), art=drop.querySelector('.art');
  const button=drop.querySelector('.choose'), hint=drop.querySelector('.note');
  const before=[art.firstElementChild,button.textContent,hint.textContent];
  const kind=input.name, limit={floor:60,video:600,reference:20}[kind];
  const clear=document.createElement('button');
  clear.type='button';clear.className='remove';clear.textContent='×';
  clear.setAttribute('aria-label','清除'+drop.querySelector('strong').textContent);
  clear.hidden=true;drop.append(clear);
  clear.onclick=e=>{e.preventDefault();e.stopPropagation();input.value='';update();};
  let blob;
  function update() {
    clear.hidden=true;
    if(blob) URL.revokeObjectURL(blob);
    art.replaceChildren(before[0]);
    button.textContent=before[1];hint.textContent=before[2];
    drop.classList.remove('ready');
    const list=Array.from(input.files);
    if(!list.length){if(kind==='floor') $('upload').elements.page.value='1';return;}
    const allowed=input.accept.split(',');
    if(list.length>(input.multiple?8:1) || list.some(f=>!f.size || f.size>limit*1024*1024 || !allowed.some(ext=>f.name.toLowerCase().endsWith(ext)))) {
      input.value='';
      warn('请检查「'+drop.querySelector('strong').textContent+'」的数量、大小和格式。'+before[2]);
      return;
    }
    $('alert').hidden=true;
    clear.hidden=false;
    drop.classList.add('ready');
    const file=list[0];
    if(kind==='floor'&&!file.name.toLowerCase().endsWith('.pdf')) $('upload').elements.page.value='1';
    if(file.name.toLowerCase().endsWith('.pdf')) {
      $('params').open=true;
      art.textContent='PDF';
    } else {
      const preview=document.createElement(kind==='video'?'video':'img');
      preview.onerror=()=>art.replaceChildren(before[0]);
      if(kind==='video'){preview.muted=true;preview.playsInline=true;preview.preload='metadata';}
      blob=URL.createObjectURL(file);preview.src=blob;
      art.replaceChildren(preview);
    }
    button.textContent=list.length===1 ? file.name : file.name+' 等 '+list.length+' 张';
    hint.textContent=(list.reduce((a,f)=>a+f.size,0)/1048576).toFixed(2)+' MB · 点击重新选择';
  }
  input.addEventListener('change',update);
  drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{
    e.preventDefault();drop.classList.remove('over');
    if(!e.dataTransfer.files.length)return;
    if(!input.multiple&&e.dataTransfer.files.length>1)return warn('此处只能放一个文件。');
    input.files=e.dataTransfer.files;update();
  };
}
document.addEventListener('dragover',e=>e.preventDefault());
document.addEventListener('drop',e=>e.preventDefault());
$('upload').addEventListener('invalid',e=>{
  if(e.target.type==='file') warn('请先选一张带尺寸的户型图，或点「用示例生成」。');
  else $('params').open=true;
},true);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let template, saving=false;
async function viewerTemplate(){
  if(!template){
    const r=await fetch('./viewer.txt');
    if(!r.ok)throw Error('三维预览组件加载失败，请检查网络后重试。');
    const html=await r.text();
    if(!html.includes('/*plan*/'))throw Error('三维预览组件不完整，请刷新后重试。');
    template=html;
  }
  return template;
}
function csv(p){
  const rows=[['类别','编号','名称','朝向','X/mm','Y/mm','高度/mm','容量或按键顺序','色温/K']];
  for(const s of p.stations)rows.push(['面板',s.id,s.name,s.face,...s.at,s.keys.map(k=>p.circuits.find(c=>c.id===k).name).join('、'),'']);
  for(const s of p.outlets)rows.push(['插座',s.id,s.name,s.face,...s.at,s.count,'']);
  for(const c of p.circuits)c.fixtures.forEach((f,i)=>rows.push(['灯具',c.id+'-'+(i+1),c.name,'',...f.slice(0,3),c.id,c.kelvin]));
  const escape=v=>'"'+String(v).replace(/^([\s]*[=+@-])/,"'$1").replaceAll('"','""')+'"';
  return '\ufeff'+rows.map(r=>r.map(escape).join(',')).join('\r\n');
}
function outputs(plan,html){
  const content=html.replace('/*plan*/',()=>JSON.stringify(plan).replaceAll('<','\\u003c'));
  return {
    'index.html':new Blob([content],{type:'text/html;charset=UTF-8'}),
    'points.csv':new Blob([csv(plan)],{type:'text/csv;charset=UTF-8'}),
    'plan.json':new Blob([JSON.stringify(plan,null,2)],{type:'application/json'})
  };
}
async function save(name) {
  if(saving||!current||active)return;
  const c=current, info=$('saveInfo');
  try {
    saving=true;
    if(!c.files[name]){
      info.classList.add('working');info.textContent='正在此设备上准备文件…';
      await delay(30);
      const mod=await import('./export.mjs');
      if(!c.files['model.glb'])c.files['model.glb']=await mod.glb(c.plan);
      if(name==='project.zip')c.files[name]=await mod.project(c.files);
    }
    const link=document.createElement('a'), url=URL.createObjectURL(c.files[name]);
    link.download=name;link.href=url;link.target='_blank';link.rel='noopener';
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(url),90000);
    info.textContent='已准备好 '+name+'。如果没有自动下载，请使用系统浏览器打开工作室后再保存。';
  }catch(e){info.textContent='保存失败。'+(e.message||'请再试一次。');}
  finally{saving=false;info.classList.remove('working');}
}
for(const a of document.querySelectorAll('[data-file]'))a.onclick=e=>{e.preventDefault();save(a.dataset.file);};
const tones={wall:'墙面',wood:'深木',oak:'浅木',fabric:'布艺',accent:'点缀'};
function photo(id,data,c){
  const link=$(id);
  link.hidden=!data;
  if(!data){link.removeAttribute('href');link.firstElementChild.removeAttribute('src');return;}
  // Top-level data: navigation is restricted. Preview images live only in this tab.
  const bytes=Uint8Array.from(atob(data.split(',')[1]),v=>v.charCodeAt(0));
  const url=URL.createObjectURL(new Blob([bytes],{type:'image/jpeg'}));
  c.urls.push(url);link.href=url;link.firstElementChild.src=url;
}
function render(c){
  const old=current;
  const {floor,video,style,plan}=c,names=plan.rooms.map(r=>r.name);
  $('stats').textContent=names.length+' 个房间 · '+plan.parts.length+' 件构件 · '+plan.actions.length+' 项交互 · '+plan.circuits.length+' 组灯';
  const source={estimate:'长边暂按 10 米估算，请在下方填入实测尺寸',ocr:'图纸自动读数，请核对',mixed:'部分尺寸按比例推算，请核对',manual:'已用填写的总尺寸'}[floor.scale];
  const labeled=floor.labels.filter(Boolean).length;
  const roles=labeled===names.length?'房名来自图纸识别，可在下方修改。':labeled?'图纸读出 '+labeled+' 处房名，其余按面积建议，请核对。':'房间用途按面积建议，可在下方调整。';
  $('verify').textContent=floor.width+' × '+floor.height+' mm · '+(c.sample?'虚构样例，已预填尺寸和房名。':source+'。'+(c.custom?'已按填写的房间用途试排。':roles));
  $('verify').classList.toggle('ok',['manual','ocr'].includes(floor.scale));
  $('open').href=URL.createObjectURL(c.files['index.html']);
  c.urls=[$('open').href];$('viewer').src=$('open').href;
  photo('floor-img',floor.preview,c);photo('video-img',video?.preview,c);
  $('clip').textContent=video?Number(video.duration).toFixed(1)+' 秒视频 · 选出 '+video.frames.length+' 帧 · 画面'+(video.brightness<.4?'偏暗':video.brightness>.65?'偏亮':'亮度适中')+'。':'未选择视频，使用默认光照。';
  $('palette').replaceChildren();
  for(const [key,name] of Object.entries(tones)){
    const swatch=document.createElement('i'), label=document.createElement('span');
    swatch.style.backgroundColor=plan.palette[key];label.title=plan.palette[key];label.append(swatch,name);$('palette').append(label);
  }
  $('colors').textContent=style?style.count+' 张参考图 · '+style.label+'。':'未选择参考图，采用默认的浅墙和木色搭配。';
  $('warnings').replaceChildren();
  for(const message of [...floor.warnings,...(video?.warnings||[]),...(style?.warnings||[])]){
    const item=document.createElement('li');item.textContent=message;$('warnings').append(item);
  }
  const fields=$('refine').elements;
  fields.width.value=floor.width;fields.height.value=floor.height;fields.ceiling.value=c.ceiling;
  fields.names.value=names.join('，');fields.names.placeholder=fields.names.value;
  $('saveInfo').textContent='离开页面前请保存模型。离线网页保留交互，GLB 适合在其他三维软件里打开。';
  current=c;show('result');
  if(old)for(const url of old.urls)URL.revokeObjectURL(url);
}
async function sampleFile(name){
  const response=await fetch('./demo/'+name);
  if(!response.ok)throw Error('未能读取示例，请检查网络。');
  const blob=await response.blob();
  return new File([blob],name,{type:blob.type});
}
function resize(f,w,h){
  if(f.width===w&&f.height===h)return f;
  const a=w/f.width,b=h/f.height;
  const scale=([x,y,r,s])=>[Math.round(x*a),Math.round(y*b),Math.round(r*a),Math.round(s*b)];
  const warnings=['已按复核尺寸缩放平面，原图仅用于核对房间编号和相对位置。'];
  if(Math.abs(a/b-1)>.08)warnings.push('图纸宽深比变化超过 8%，请确认输入的是含外墙的尺寸。');
  return {...f,width:w,height:h,scale:'manual',warnings,rooms:f.rooms.map(scale),
    walls:f.walls.map(row=>[...scale(row),Math.max(1,Math.round(row[4]*(row[0]===row[2]?a:b)))])};
}
function phase(n,text,skip){
  $('phase').textContent=text;document.querySelector('progress').value=n;
  $('skip').hidden=!skip;$('skip').onclick=skip?()=>{skip();$('skip').hidden=true;}:null;
  $('detail').textContent=skip?'首次识别会加载文字识别组件。网络较慢时可以跳过，稍后再填。':'文件只在此设备上处理，请保持窗口打开。';
}
const val=(form,k)=>form.get(k)?Number(form.get(k)):undefined;
async function run(mode,data) {
  if(active||saving)return;
  active=true;show('busy');phase(1,'读取资料');await delay(30);
  try{
    const sample=mode==='sample';
    let floor,video,style,roomNames=null,ceiling=2700;
    if(mode==='refine'){
      floor=resize(current.original,val(data,'width'),val(data,'height'));video=current.video;style=current.style;
      ceiling=val(data,'ceiling');
      const str=data.get('names').trim();
      if(str){
        roomNames=str.split(/[,，、]/u).map(n=>n.trim());
        if(roomNames.length!==floor.rooms.length||roomNames.some(n=>!n))throw Error('请按图中编号填写 '+floor.rooms.length+' 个房间名称，用逗号分隔。');
        if(roomNames.some(n=>!(/^[\p{L}\p{N}_ ·（）()\-]{1,22}$/u.test(n))||n[0]==='-'))throw Error('房间名请使用汉字、字母、数字和常用括号，每个不超过 22 个字。');
      }
    }else{
      const inputs=sample?await Promise.all(['floor.png','tour.mp4','warm.jpg'].map(sampleFile)):
        [data.get('floor'),data.get('video'),...data.getAll('reference')];
      const [drawing,clip,...refs]=inputs;
      const opts=sample?{width:8600,height:5600,page:1,quick:true}:{width:val(data,'width'),height:val(data,'height'),page:val(data,'page')||1,quick:data.has('quick')};
      if(!sample)ceiling=val(data,'ceiling')||2700;
      phase(2,'识别墙线与房间');await delay(20);
      floor=await readDrawing(drawing,opts,(text,skip)=>phase(2,text,skip));
      if(sample)roomNames=['客厅','卧室','书房'];
      if(floor.rooms.length>45||floor.walls.length>600)throw Error('识别到过多墙线或区域，请裁出单户单层的平面图。');
      phase(3,'提取视频关键帧');await delay(25);
      if(clip?.size)video=await analyzeVideo(clip);
      phase(4,'提取材质配色');await delay(25);
      const images=refs.filter(f=>f.size);
      if(images.length)style=await analyzeStyle(images);
    }
    phase(5,'布置家具、灯具与插座');await delay(25);
    const plan=makePlan(floor,video,style,{ceiling,roomNames});
    if(sample)plan.caption='虚构三室 · 浏览器生成示例';
    phase(6,'核对构件与开合空间');await delay(25);
    validate(plan);
    phase(7,'生成三维预览');
    const files=outputs(plan,await viewerTemplate());
    render({plan,files,floor,original:mode==='refine'?current.original:floor,video,style,ceiling,custom:!!roomNames,sample});
  }catch(e){
    show(current?'result':'intake');
    const message=String(e?.message||'');
    warn(/[\u4e00-\u9fff]/.test(message)?message:'生成中断，请检查浏览器网络和所选文件，换用较小的文件重试。');
  }finally{active=false;}
}
$('demo').onclick=()=>run('sample');
$('upload').onsubmit=e=>{e.preventDefault();run('upload',new FormData(e.target));};
$('review').onclick=()=>$('adjust').scrollIntoView({behavior:'smooth'});
$('refine').onsubmit=e=>{e.preventDefault();run('refine',new FormData(e.target));};
$('demo').disabled=$('generate').disabled=false;
