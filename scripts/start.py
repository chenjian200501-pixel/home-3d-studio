"""Bootstrap and launch the local application. No model data goes to a remote API."""
import argparse
import os
from pathlib import Path
import shutil
import subprocess
import sys
import venv

from init_project import initialize


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('project', type=Path, help='新工作目录或此前初始化的 2.0 目录')
    parser.add_argument('--no-open', action='store_true', help='只显示地址，不自动打开浏览器')
    parser.add_argument('--port', type=int, default=0, help='默认自动选空闲端口')
    parser.add_argument('--setup-only', action='store_true', help='仅初始化，供 CLI 使用')
    args = parser.parse_args()
    if sys.version_info < (3, 10):
        parser.error('需要 Python 3.10 或更高版本。')
    required = ('node', 'npm', 'ffmpeg', 'ffprobe')
    missing = [tool for tool in required if not shutil.which(tool)]
    if missing:
        parser.error('请先安装 Node.js 22 和 FFmpeg，当前缺少 '+', '.join(missing))
    if int(subprocess.check_output(['node', '-p', 'process.versions.node.split(".")[0]'])) < 22:
        parser.error('需要 Node.js 22 或更高版本。')
    os.umask(0o077)
    project = args.project.expanduser().absolute()
    if project.exists():
        if not (project/'tools/studio.py').is_file() or project.is_symlink():
            parser.error('目标目录已有其他内容。请选择一个新目录，保留旧工程。')
    else:
        initialize(project)
    py = project/'.venv'/('Scripts/python.exe' if os.name=='nt' else 'bin/python')
    if not py.is_file():
        print('正在准备本地 Python 环境…', flush=True)
        venv.create(project/'.venv', with_pip=True)
    marker = project/'.venv'/'studio-ready'
    requirements = (project/'requirements.txt').read_bytes()
    if not marker.is_file() or marker.read_bytes()!=requirements:
        subprocess.run([str(py), '-m', 'pip', 'install', '--disable-pip-version-check', '-r', 'requirements.txt'],
                       cwd=project, check=True)
        marker.write_bytes(requirements)
    if not all((project/'node_modules'/name/'package.json').is_file()
               for name in ('three','esbuild','qrcode','playwright-core')):
        subprocess.run([shutil.which('npm'),'ci','--no-fund','--no-audit'],cwd=project,check=True)
    if args.setup_only:
        print('已准备好本地工程。进入目录后用虚拟环境的 Python 运行 tools/studio.py。')
        return
    command = [str(py), 'tools/studio.py', 'serve', '--port', str(args.port)]
    if args.no_open:
        command.append('--no-open')
    os.chdir(project)
    os.execv(str(py),command)


if __name__=='__main__':
    main()
