# Home 3D Studio 2.0

用一张带尺寸的户型图生成可以旋转查看的三维住宅。放大房间，试开柜门、拉出抽屉，切换灯光，查看开关和插座。还可以用实拍视频核对现场，用装修参考图搭配颜色。

## 在线体验

点击下方链接或用手机扫码，无需安装或登录。两个入口都能生成模型，一个打开慢时，可以换另一个。没有图纸也可以点「用示例生成」。

| [打开 GitHub Pages 版](https://chenjian200501-pixel.github.io/home-3d-studio/) | [打开 Netlify 版](https://home-3d-workshop.netlify.app/) |
| :---: | :---: |
| <a href="https://chenjian200501-pixel.github.io/home-3d-studio/"><img src="docs/github-pages-qr.png" width="150" height="150" alt="扫码打开 GitHub Pages 版三维工作室"></a> | <a href="https://home-3d-workshop.netlify.app/"><img src="docs/studio-qr.png" width="150" height="150" alt="扫码打开 Netlify 版三维工作室"></a> |
| [高清二维码](docs/github-pages-qr.png) | [高清二维码](docs/studio-qr.png) |

## 第一次使用网页版

1. **选户型图。** 支持 JPG、PNG、WebP 和 PDF。多页 PDF 可在「图纸页码与尺寸」中指定页码。尽量选墙线清晰、摆正的单层平面图。
2. **按需加资料。** 实拍视频和装修参考图都可以省略。视频推荐 H.264 编码的 MP4。参考图最多选 8 张。
3. **点「生成三维模型」。** 在「核对与调整」中对照墙线、房间编号和图纸尺寸。读不到尺寸时可手填总宽、进深和层高，单位为毫米。按编号修改房间名称后，点「按调整重新生成」试排家具。
4. **保存结果。** 下载「离线网页」可以继续旋转、开柜和试灯。后续要改模型就下载「可编辑工程 ZIP」。另有静态 GLB、点位表 CSV 和模型参数 JSON。

**网页版在当前浏览器里处理资料，图纸、视频和照片不会上传到服务器。** 两个站点之间不会同步方案。切换站点、刷新、关页或重新生成前，请先下载要保留的版本。上面的链接和二维码只会打开工作室首页。想让家人看你的方案，可以把下载的离线网页单独发给他们。

[网页版使用与部署说明](web/README.md)　·　[网页版源码](web/)　·　[下载完整仓库源码](https://github.com/chenjian200501-pixel/home-3d-studio/archive/refs/heads/main.zip)

![用虚构户型生成的交互式三维模型，包含客厅、卧室和书房](docs/preview.png)

## 选择适合你的用法

| 用法 | 需要准备什么 | 如何保留方案 |
| --- | --- | --- |
| 网页版 · [GitHub Pages](https://chenjian200501-pixel.github.io/home-3d-studio/) / [Netlify](https://home-3d-workshop.netlify.app/) | 支持 WebGL 2 的浏览器与一张户型图，或直接试用示例 | 离开页面前下载文件 |
| 本机工作室 | 安装下方运行环境，准备户型图、视频和参考图 | 每次生成都保存在本机，可以按任务编号重新打开 |
| [Agent 技能](SKILL.md) | 让能读取附件并运行命令的 Agent 使用 Skill | 在私有工程内继续精修、校验和维护版本 |

[下载本机版 Skill 2.0.0](https://github.com/chenjian200501-pixel/home-3d-studio/releases/download/v2.0.0/home-3d-studio.zip)　·　[离线交互示例](https://github.com/chenjian200501-pixel/home-3d-studio/releases/download/v2.0.0/home-3d-demo.html)　·　[三份样例素材](https://github.com/chenjian200501-pixel/home-3d-studio/releases/download/v2.0.0/home-3d-examples.zip)　·　[通用模型指令](docs/prompt.md)　·　[所有版本](https://github.com/chenjian200501-pixel/home-3d-studio/releases)

## 安装和运行本机工作室

想在自己的电脑上留存每次生成的版本，可以使用本机工作室。以下安装步骤仅用于本机版。要自行构建网页版，请看 [web/README.md](web/README.md)。

![本机工作室的上传页，分别选择带尺寸的户型图、房屋实拍视频和装修参考图](docs/studio.png)

### 1. 准备运行环境

需要 Python 3.10 或更新版本、Node.js 22 或更新版本、npm 和 FFmpeg（含 ffprobe）。导入 PDF 需要 Poppler 的 pdftoppm。建议安装 Tesseract 和英文语言包来读取毫米标注。要尝试识别中文房名，再安装简体中文语言包。

| 系统 | 常用安装方法 |
| --- | --- |
| macOS，已安装 Homebrew | `brew install python node ffmpeg poppler tesseract tesseract-lang` |
| Debian / Ubuntu | `sudo apt install python3 python3-venv ffmpeg poppler-utils tesseract-ocr tesseract-ocr-eng tesseract-ocr-chi-sim`，另装 Node.js 22+ 和 npm |
| Windows | 安装 Python 3、Node.js 22+ 和 FFmpeg，将它们的可执行文件目录加入 PATH。按需安装 Poppler 和 Tesseract，重开 PowerShell |

首次启动会在新工程目录里用 pip 和 npm 安装依赖，需要联网或已有缓存。上传页只监听本机的 `127.0.0.1`。建模无需云端 API 或密钥。

### 2. 启动上传页

解压安装包，打开终端，进入能看到 `home-3d-studio` 文件夹的上一级目录。第一次使用请选一个还不存在的工作目录，放在技能目录之外。

**macOS / Linux**

```sh
python3 home-3d-studio/scripts/start.py ./my-home
```

**Windows PowerShell**

```powershell
py -3 .\home-3d-studio\scripts\start.py .\my-home
```

浏览器会自动打开。如果没有打开，复制终端打印的本机地址。点「用虚构样例体验」就能从三份内置素材重新生成模型。关闭服务时在终端按 Ctrl+C。下次运行同一条命令就能继续使用这个工作目录。

### 3. 在本机版导入三类资料

| 上传区 | 文件 | 实际用途 |
| --- | --- | --- |
| 带尺寸的户型图 | 一张 PNG、JPG、WebP 或一份 PDF，最多 60 MB | 识别横纵墙线、缺口、房间净空和外墙总尺寸。优先选摆正的浅底深墙平面图 |
| 房屋实拍视频 | 一段 MP4、MOV、M4V、WebM、MKV 或 AVI，最多 600 MB | 抽取带时间点的关键帧，估计画面明暗和冷暖，用于现状地面示意色和补光建议 |
| 装修参考图 | 1 至 8 张 JPG、PNG 或 WebP，每张最多 20 MB | 提取墙面、深浅木色、布艺与点缀色。多张图片会综合取色 |

1. 分别拖入三类文件。多页 PDF 展开「图纸页码与尺寸」，选有完整墙体和尺寸的平面图页。尽量裁掉大图框、图签和相邻户型。吊顶定位图和柜体立面可以留给 Agent 精修时参考。
2. 点「生成三维模型」。图边毫米数字缺失或读不清时，系统会按已知单边推算另一边。两边都未知时先按长边 10 米估算。默认层高为 2700 毫米。
3. 打开「核对与调整」。对照原图检查橙色墙线、青色净空框、房间编号和实拍画面。输入外墙总宽、进深、层高和房间用途，点「按调整重新生成」。旧版会保留。房名会影响家具，例如把卧室改成书房会尝试布置书桌、座椅和书柜。
4. 保存「离线网页」和「可编辑工程 ZIP」。想导入其他三维软件可下载静态 GLB。灯具、开关和插座另有 CSV。重新启动后，在同一工程的本机地址后加 `?job=任务编号` 可返回该版，编号就是 `private/jobs/` 里的 24 位文件夹名。

**先确认比例和墙线，再看家具。** 常见房名会尝试从图中读取，其余按面积和形状建议。异形房间只取内部矩形区域试放家具，空间不足会跳过部分物件。斜墙、弧墙、宽开口、细双线墙和复杂家具线容易漏识别。视频不能直接给出准确的梁高、窗位或照度，参考图也只用于配色。生成结果用于讨论方案，施工前仍需复尺。

原始上传副本在任务处理结束后清理。带图纸和视频内容的预览、报告及模型留在本地 `my-home/private/jobs/`。下载的工程包不含原始附件和识别预览，但模型本身会暴露户型。若不希望住宅资料进入在线聊天平台，请使用本机页面。

## 在 Agent 中安装和使用 Skill

### Codex

下载 [home-3d-studio.zip](https://github.com/chenjian200501-pixel/home-3d-studio/releases/latest/download/home-3d-studio.zip)，解压后把整个 `home-3d-studio` 文件夹放到 Codex 的技能目录。检查 `SKILL.md` 直接位于该文件夹内。使用自定义 `CODEX_HOME` 时，放到其下的 `skills` 目录。

| 系统 | 安装后应能找到的文件 |
| --- | --- |
| macOS / Linux | `~/.codex/skills/home-3d-studio/SKILL.md` |
| Windows | `%USERPROFILE%\.codex\skills\home-3d-studio\SKILL.md` |

也可以用 Git 安装。以下命令与手动解压任选一种。

**macOS / Linux**

```sh
mkdir -p "${CODEX_HOME:-$HOME/.codex}/skills"
git clone https://github.com/chenjian200501-pixel/home-3d-studio.git "${CODEX_HOME:-$HOME/.codex}/skills/home-3d-studio"
```

**Windows PowerShell**

```powershell
$CodexRoot = if ($env:CODEX_HOME) { $env:CODEX_HOME } else { Join-Path $HOME '.codex' }
$SkillsDir = Join-Path $CodexRoot 'skills'
New-Item -ItemType Directory -Force -Path $SkillsDir | Out-Null
git clone https://github.com/chenjian200501-pixel/home-3d-studio.git (Join-Path $SkillsDir 'home-3d-studio')
```

从旧版 ZIP 升级时，先把原技能目录移到技能目录之外留作备份，再放入新版。已有住宅工程请保留原目录。工作室初始化时会复制工具，升级后首次启动请给新版指定新工作目录。

重新打开 Codex，在项目目录里新建会话，输入 `$home-3d-studio`。如果没有出现，检查解压后是否多套了一层目录。已经用 Git 安装的用户可以进入技能目录，确认本地改动已保存，再执行 `git pull --ff-only` 更新。

### 其他 Agent 和聊天模型

- **Claude Code** 可将解压后的文件夹放入 `~/.claude/skills/`，在会话中输入 `/home-3d-studio`。
- **能读文件和运行命令的 Agent** 可以直接打开仓库，先读 [SKILL.md](SKILL.md)，再按任务选择对应的文档和脚本。使用时保留整个目录结构。
- **只能对话的模型** 可以上传 [通用模型指令 Markdown](docs/prompt.md)，再提供图纸和目标。模型可以给出设计、参数与代码。构建、测试和发布需要可执行环境。

## 直接复制给 Agent 的用法

**第一次做自己的户型**

> 使用 $home-3d-studio，直接读取我上传的带尺寸户型图、实拍视频和装修参考图，在本机生成交互式三维模型。对照图纸和关键帧复核墙线与房间用途，标出估算尺寸，给我离线网页和可编辑工程。先不发布。

Agent 可以直接用附件路径建模，无需用户在页面里再选一次文件。具体命令和复核方法见[导入与复核](references/import.md)。已安装到 Codex 的用户也可以直接启动上传页。

```sh
python3 "${CODEX_HOME:-$HOME/.codex}/skills/home-3d-studio/scripts/start.py" ./my-home
```

**改动已有方案**

> 使用 $home-3d-studio，保留现有书桌灯，再加一组层板灯。门口和桌旁都能控制它。同步修改三维模型、灯位图和开关清单，检查两边能否互相关灯，其他灯组保持原来的状态。

**维护已上线的版本**

> 使用 $home-3d-studio，为这次改动制作脱敏加密包。保留原来的站址、密钥和二维码，核对本地文件与线上版本，先给我预检结果，暂不上传。

## 继续精修模型

将下载的 `project.zip` 解压到新目录，进入其中的 `home/`，修改该目录里的 `plan.json`。工作室根目录的同名文件是手工教学样例。Skill 2.0 沿用版本 1 的[模型数据格式](references/model.md)。

```sh
npm ci
npm run check
npm run build
npm run smoke
```

每次修改后用新的 `build/index.html` 验收。开合检查只抽样检查指定的构件，多个活动件一起运动、安装公差等还需单独核实。

### 运行本机版测试

下载完整仓库后，从仓库根目录执行以下命令。假定已用 `scripts/start.py` 在同级创建了 `my-home`。其中两项集成测试需要环境变量 `HOME3D_NODE_MODULES` 指向已安装的 Node 依赖。

```sh
HOME3D_NODE_MODULES=../my-home/node_modules ../my-home/.venv/bin/python -m unittest discover -s tests -v
```

## 可选的手工建模两室示例

准备 Python 3.10 或更高版本、Node.js 22 和 npm。以下命令在**技能目录外**创建独立工程。已下载 ZIP 的用户从解压目录的上一级开始，跳过第一行。Windows 可将 `python3` 换成 `py -3`。

```sh
git clone https://github.com/chenjian200501-pixel/home-3d-studio.git
python3 home-3d-studio/scripts/init_project.py ./demo-home
cd demo-home
npm ci
npm run check
npm run build
```

打开 `demo-home/build/index.html` 即可试用。初始化脚本只写入新目录。如果目录已经存在，请换一个新名字。维护已有工程时直接进入原工程目录。

| 生成的文件 | 用途 |
| --- | --- |
| `plan.json` | 可编辑的户型数据，包含构件、材质、动作、灯组、开关和插座 |
| `build/index.html` | 包含交互功能的离线单文件网页 |
| `build/model.glb` | 改造方案初始姿态的静态模型，可导入三维软件 |
| `build/points.csv` | 灯具、开关键序和插座点位表 |
| `private/decisions.md` | 在本地记录尺寸依据、待核项与改版决定 |

**试着做一次改动。** 把 `plan.json` 中「办公」场景的 `reading` 从 `100` 改为 `60`，重新运行 `npm run build` 并刷新网页。选择「灯控」→「办公」，确认书桌灯变为 60%。修改构件和灯组的方法见[数据说明](references/model.md)。

### 测试手机和电脑布局

在生成的工程目录运行 `npm run smoke`。这一步需要支持 WebGL 2 的 Chrome 或 Chromium。`npm ci` 不会安装浏览器。找不到浏览器时可先运行 `npx playwright-core install chromium`，或将环境变量 `BROWSER_PATH` 指向本机浏览器可执行文件。

脚本测试手机竖屏、横屏和桌面布局，把截图保存在 `private/test-*/`。请检查柜门开合、灯位连线和按钮有无遮挡。模拟视口只能覆盖部分真机使用情况。

### 缺少附件时手工整理证据

1. 将有权使用的图纸、视频放在新工程的 `private/` 目录中。记录图纸版次、页码和拍摄位置。
2. 按需抽取图纸和视频帧。PDF 需要 Poppler，视频需要 FFmpeg。只有一种资料时，删掉另一组参数。

   ```sh
   python3 tools/evidence.py --batch survey --pdf private/floor.pdf --pages 1,2 --video private/walk.mp4 --times 0,3.5,12
   ```

3. 打开 `private/evidence/survey/` 核对图片与文字，用已知尺寸校准比例。抽取脚本只整理证据，墙体位置、门窗朝向和柜体尺寸仍需结合原图确认。
4. 请 Agent 按[设计与复核方法](references/design.md)替换示例数据。重建并测试，保留上一版可回退的工程。

开合检查按 `against` 指定的对象抽样计算。未列出的障碍、多个活动件的组合和安装公差要另查。照明用于方案比较。拆改、承重、防水、配电和儿童防护需要现场专业人员复核。

## 单独分享住宅模型与维护版本

要给家人或设计师发送某一套住宅的专属链接，可按下方步骤单独打包。在线工作室的二维码只用于打开工具。

**真实住宅工程请放在独立的私有目录。** `plan.json`、HTML、GLB 和截图都能暴露户型。完整分享链接及二维码包含访问密钥，请仅交给指定接收人。

| 任务 | 详细步骤 |
| --- | --- |
| 生成加密网页、私人链接与二维码 | [本地打包、旧链接迁移和解密测试](references/sharing.md) |
| 同步 Netlify 和 GitHub Pages | [目标核对、逐站发布、匿名回读与回退](references/publishing.md) |
| 接手旧工程 | [定位源码、检查受影响的功能和保存版本](references/maintenance.md) |

发布脚本默认只检查本地文件。明确授权后，使用独立的托管站点，仅上传经核对的 `publish/index.html`。本仓库用于分发 Skill，个人住宅模型请另设托管项目。
