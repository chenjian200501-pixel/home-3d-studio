# Home 3D Studio 网页版

[返回项目首页](../README.md)

| [打开 GitHub Pages 版](https://chenjian200501-pixel.github.io/home-3d-studio/) | [打开 Netlify 版](https://home-3d-workshop.netlify.app/) |
| :---: | :---: |
| <a href="https://chenjian200501-pixel.github.io/home-3d-studio/"><img src="../docs/github-pages-qr.png" width="150" height="150" alt="扫码打开 GitHub Pages 版三维工作室"></a> | <a href="https://home-3d-workshop.netlify.app/"><img src="../docs/studio-qr.png" width="150" height="150" alt="扫码打开 Netlify 版三维工作室"></a> |
| [高清二维码](../docs/github-pages-qr.png) | [高清二维码](../docs/studio-qr.png) |

无需安装或注册。打开网页后点「用示例生成」，可以看到虚构的客厅、卧室和书房。试着进入「开合」拉出抽屉，或在「灯控」里点「看联控」，找到不同位置控制的同一盏灯。

![网页版首页，户型图必选，房屋实拍视频和装修参考图选填](../docs/web.png)

## 换成自己的户型

| 文件 | 限制 | 生成时的用途 |
| --- | --- | --- |
| 带尺寸的户型图 | 一份 PDF 或一张 JPG、PNG、WebP，最多 60 MB | 识别墙线、总宽、进深和常见房名，划分房间 |
| 实拍视频，可选 | 一段 MP4、MOV、M4V 或 WebM，最多 600 MB | 选取带时间点的画面，估计明暗和冷暖，供核对现场和试灯时参考 |
| 装修参考图，可选 | 1 至 8 张 JPG、PNG 或 WebP，每张最多 20 MB | 提取墙面、深木、浅木、布艺和点缀色 |

1. 选择文件或拖入对应区域。图纸宜保留外墙和总尺寸，裁掉图签、其他户型和大图框。PDF 可在「图纸页码与尺寸」里选页。
2. 点「生成三维模型」。首次识别文字会下载识别组件，网络慢时可以跳过。只有一个方向的尺寸时，另一边按图上比例推算。两个方向都未知时暂按长边 10 米估算，默认层高 2700 毫米。
3. 在「核对与调整」里检查橙色墙线、蓝绿色净空框、房间编号及视频帧。按外墙外缘填写总宽和进深，按编号填写房名，用逗号分隔。把卧室改成书房后重新生成，看看能否放下书桌、座椅和书柜。
4. 想保留旧版，先下载再重新生成。调整总宽和进深会按比例缩放平面。若局部墙线、门窗开口有误，可换清晰图纸，或下载工程后按[模型格式](../references/model.md)精修。

**保存和分享。** 网页在本机浏览器处理文件，不上传原图、视频和照片，也不在服务器保存模型。两个入口独立运行，切换站点、刷新或关闭页面前请先下载。工作室网址和二维码都只打开首页。下载的离线网页保留交互功能，可单独交给指定接收人。工程 ZIP 包含可编辑的户型数据，请妥善保管。

**遇到问题时。** 看不到三维预览时，请在支持 WebGL 2 的新版浏览器打开。视频解码能力与设备有关，推荐 H.264 编码的 MP4。大视频处理较慢时可以先用短片，或只选户型图生成。斜墙、弧墙、复杂线条和较大的开口容易漏识别。模型用于讨论方案，施工前仍需现场复尺。

## 从源码构建

下载[完整仓库](https://github.com/chenjian200501-pixel/home-3d-studio/archive/refs/heads/main.zip)并解压，或用 Git 克隆。保留根目录下的 `assets/` 和 `scripts/`，构建时会复用其中的查看器、工程模板和虚构样例。使用 Node.js 22.13 或更新版本及 npm。下面从仓库根目录开始。

```sh
cd web
npm ci
npm run build
```

生成的静态站点位于 `web/dist/`。要在本机试用，在同一个 `web/` 目录运行以下命令，再打开 <http://127.0.0.1:8080/>。Windows 可将 `python3` 换成 `py -3`。也可以使用其他本地静态服务器。

```sh
python3 -m http.server 8080 --bind 127.0.0.1 --directory dist
```

### 运行浏览器测试

构建完成后，在 `web/` 下运行 `npm test`。测试会用一个临时的本机端口打开站点，分别检查域名根目录和 GitHub Pages 项目子目录下的示例生成，再核对二维码、三份样例文件导入、尺寸识别、交互和工程下载。需要支持 WebGL 2 的 Chrome，可将 `BROWSER_PATH` 指向浏览器的可执行文件。

### 自行部署到 GitHub Pages

本仓库的 `main` 分支存放 Skill 和源码，`gh-pages` 分支只存放网站文件。两个网站单独发布，更新使用说明不会自动发布网站。

1. 在 `web/` 目录运行下面的命令，把示例地址换成自己的 Pages 网址。保留仓库名和末尾的 `/`，页面底部的「网站二维码」会使用这个地址。

   ```sh
   STUDIO_URL=https://chenjian200501-pixel.github.io/home-3d-studio/ npm run build
   npm test
   ```

2. 在自己的仓库中，把 `web/dist/` **里面的文件**提交到专用的 `gh-pages` 分支根目录。包括隐藏文件 `.nojekyll`，确保 `index.html` 直接位于根目录。如果已有网站，先确认分支用途，避免覆盖。不要上传住宅工程、原始素材或访问密钥。
3. 首次发布时，进入 GitHub 仓库的 **Settings → Pages**，选择 **Deploy from a branch**，分支选 `gh-pages`，目录选 `/ (root)`，保存。此后更新该分支即可重新发布。
4. 发布完成后，用未登录的浏览器打开网址，生成示例，导入一张图纸，下载可编辑工程。扫码确认打开的是本站。仓库里对应的高清二维码文件是 `docs/github-pages-qr.png`。

### 自行部署到 Netlify

- **手动部署**时，先用 Netlify 站址重新构建，例如 `STUDIO_URL=https://home-3d-workshop.netlify.app/ npm run build`。把 `web/dist/` 文件夹放到一个独立的静态站点。目录顶层应有 `index.html` 和 `_headers`。
- **从 Git 构建**时，使用完整仓库作为源码，基目录为仓库根目录，构建命令为 `npm --prefix web ci && npm --prefix web run build`，发布目录为 `web/dist`。无需另外部署 Python 服务。
- **自有站点的二维码**默认指向本项目的 Netlify 站。请将 `STUDIO_URL` 改为自己的 HTTPS 网址，以 `/` 结尾。不要填带密钥或参数的住宅模型链接。文档里的 Netlify 二维码使用 `docs/studio-qr.png`。
- **发布后核验**时，用未登录的浏览器打开首页，试用虚构样例并下载离线网页。扫码确认目标站点。住宅模型和网页工作室应分别托管，避免覆盖原有展示页。

每次构建都会替换 `web/dist/`。要同时维护两个入口，请先保存第一份构建结果和其中的 `studio-qr.png`，再构建另一份。更换网址后，更新两份 README 和 Skill 指令里的对应链接，并替换对应的高清二维码。
