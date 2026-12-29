"""Create a new local project. Existing directories and remote sites are untouched."""
import argparse
from pathlib import Path
import shutil
import os

def initialize(destination):
    """Copy an editable, standalone project to a new directory."""
    target=Path(destination).expanduser().absolute()
    root=Path(__file__).resolve().parents[1]
    if target.exists() or target.is_symlink():
        raise FileExistsError("目标目录已存在，初始化只接受新路径。")

    os.umask(0o077)
    starter=root/'assets'/'starter'
    files=['build.mjs','geometry.mjs','viewer.mjs','check.mjs','template.html','plan.json','package.json','package-lock.json']
    tools=['smoke.mjs','share.mjs','release.py','evidence.py','studio.py','floor.py','media.py','furnish.py']
    more={'tools/ui':root/'assets/studio','tools/examples':root/'assets/examples'}
    for f in [starter/k for k in files]+[root/'scripts'/k for k in tools]:
        if f.is_symlink() or not f.is_file():raise FileNotFoundError('模板缺少普通文件 '+f.name)
    target.mkdir(parents=True,exist_ok=False)
    for d in ('private','tools'):(target/d).mkdir(mode=0o700)
    for f in files:shutil.copyfile(starter/f,target/f)
    for f in tools:shutil.copyfile(root/'scripts'/f,target/'tools'/f)
    for path,folder in more.items():
        (target/path).mkdir()
        for f in folder.iterdir():
            if f.is_file() and f.suffix in {'.html','.css','.js','.png','.jpg','.mp4'} and not f.is_symlink():
                shutil.copyfile(f,target/path/f.name)
    shutil.copyfile(root/'requirements.txt',target/'requirements.txt')
    (target/'.gitignore').write_text('.venv/\nprivate/\nbuild/\npublish/\nnode_modules/\n.netlify/\n.env*\n*.log\n.DS_Store\n',encoding='utf-8')
    (target/'private'/'decisions.md').write_text('''# 项目记录

## 已确认和待复核

| 编号 | 房间 / 构件 | 证据页或秒数 | 现状 / 设计 | 尺寸及基准 | 判断依据 | 待复核 |
| --- | --- | --- | --- | --- | --- | --- |

## 版本与验收

| 版本 | 用户确认的变化 | 保留内容 | 验证结果 | 上一版位置 | 发布范围 |
| --- | --- | --- | --- | --- | --- |
''',encoding='utf-8')
    return target

def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination",type=Path,help="new project folder")
    args=parser.parse_args()
    try:
        initialize(args.destination)
    except FileExistsError as error:
        parser.error(str(error))
    print("已初始化虚构示例，进入新目录执行 npm ci 和 npm run build。请按实际资料替换 plan.json。")
if __name__=='__main__':
    main()
