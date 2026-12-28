# Home 3D Studio · 住宅三维设计与发布

把户型图、定制柜图纸和现场视频交给 AI Agent，和它一起搭建能在手机、电脑上操作的住宅模型。你可以在网页里试开柜门、拉出抽屉，或从书桌旁关掉在门口打开的灯。

**[下载 Skill](https://github.com/chenjian200501-pixel/home-3d-studio/releases/latest/download/home-3d-studio.zip)**　·　[下载离线交互示例](https://github.com/chenjian200501-pixel/home-3d-studio/releases/latest/download/home-3d-demo.html)　·　[通用模型指令](docs/prompt.md)　·　[所有版本](https://github.com/chenjian200501-pixel/home-3d-studio/releases)

![虚构两室样例中，书柜双门和抽屉已经打开，右侧可以控制沙发、背柜和窗帘](docs/preview.png)

## 先试一试

下载上面的 HTML 文件，用支持 WebGL 2 的浏览器打开。示例只有一间起居室和一间书房，布局与尺寸都是虚构的。无需安装开发工具，也无需登录。

| 想看什么 | 在页面里怎么操作 |
| --- | --- |
| 改造前后的区别 | 选「户型」，切换「交付现状」和「改造方案」。拖动旋转，点击房间放大 |
| 柜门和抽屉 | 选「开合」，打开书柜左右门、拉出底部抽屉，再点「全部复位」 |
| 两处控制同一盏灯 | 选「灯控」→「看联控」，先选「全关」，在 C 面板开书桌灯，再用 D 面板关灯 |
| 插座位置和高度 | 选「点位」，点平面图上的编号查看用途、数量和面板中心高度 |

## 安装 Skill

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

重新打开 Codex，在项目目录里新建会话，输入 `$home-3d-studio`。如果没有出现，检查解压后是否多套了一层目录。已经用 Git 安装的用户可以进入技能目录，确认本地改动已保存，再执行 `git pull --ff-only` 更新。

### 其他 Agent 和聊天模型

- **Claude Code** 可将解压后的文件夹放入 `~/.claude/skills/`，在会话中输入 `/home-3d-studio`。
- **能读文件和运行命令的 Agent** 可以直接打开仓库，先读 [SKILL.md](SKILL.md)，再按任务选择对应的文档和脚本。使用时保留整个目录结构。
- **只能对话的模型** 可以上传 [通用模型指令 Markdown](https://github.com/chenjian200501-pixel/home-3d-studio/releases/latest/download/home-3d-prompt.md)，再提供图纸和目标。模型可以给出设计、参数与代码。构建、测试和发布需要可执行环境。

## 直接复制给 Agent 的用法

**第一次做自己的户型**

> 使用 $home-3d-studio，核对我提供的户型图、柜体图和现场视频。把已确认的尺寸、推测值和待复尺项分开记录。保留现状，另建改造方案。先做客厅和书房，让我能开柜门、看插座、试灯，再扩展到全屋。只做本地预览。

**改动已有方案**

> 使用 $home-3d-studio，保留现有书桌灯，再加一组层板灯。门口和桌旁都能控制它。同步修改三维模型、灯位图和开关清单，检查两边能否互相关灯，其他灯组保持原来的状态。

**维护已上线的版本**

> 使用 $home-3d-studio，为这次改动制作脱敏加密包。保留原来的站址、密钥和二维码，核对本地文件与线上版本，先给我预检结果，暂不上传。

## 从源码运行两室示例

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

## 换成自己的房子

1. 将有权使用的图纸、视频放在新工程的 `private/` 目录中。记录图纸版次、页码和拍摄位置。
2. 按需抽取图纸和视频帧。PDF 需要 Poppler，视频需要 FFmpeg。只有一种资料时，删掉另一组参数。

   ```sh
   python3 tools/evidence.py --batch survey --pdf private/floor.pdf --pages 1,2 --video private/walk.mp4 --times 0,3.5,12
   ```

3. 打开 `private/evidence/survey/` 核对图片与文字，用已知尺寸校准比例。抽取脚本只整理证据，墙体位置、门窗朝向和柜体尺寸仍需结合原图确认。
4. 请 Agent 按[设计与复核方法](references/design.md)替换示例数据。重建并测试，保留上一版可回退的工程。

开合检查按 `against` 指定的对象抽样计算。未列出的障碍、多个活动件的组合和安装公差要另查。照明用于方案比较。拆改、承重、防水、配电和儿童防护需要现场专业人员复核。

## 加密分享与版本维护

**真实住宅工程请放在独立的私有目录。** `plan.json`、HTML、GLB 和截图都能暴露户型。完整分享链接及二维码包含访问密钥，请仅交给指定接收人。

| 任务 | 详细步骤 |
| --- | --- |
| 生成加密网页、私人链接与二维码 | [本地打包、旧链接迁移和解密测试](references/sharing.md) |
| 同步 Netlify 和 GitHub Pages | [目标核对、逐站发布、匿名回读与回退](references/publishing.md) |
| 接手旧工程 | [定位源码、检查受影响的功能和保存版本](references/maintenance.md) |

发布脚本默认只检查本地文件。明确授权后，使用独立的托管站点，仅上传经核对的 `publish/index.html`。本仓库用于分发 Skill，个人住宅模型请另设托管项目。
