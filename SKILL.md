---
name: home-3d-studio
description: 根据带尺寸的户型图、实地拍摄视频和装修参考图自动生成可编辑的交互式住宅三维模型。也适用于手工建模、维护已有装修方案、核对定制柜干涉与灯控、导出离线网页和 GLB，以及在 Netlify 或 GitHub Pages 加密分享、保留原链接和二维码。
metadata:
  version: "2.0.0"
---

# Home 3D Studio 2.0

## 选择入口

用户想在线体验、扫码使用或只提供了一张户型图时，可直接给出 [GitHub Pages 版](https://chenjian200501-pixel.github.io/home-3d-studio/)（[二维码](https://chenjian200501-pixel.github.io/home-3d-studio/studio-qr.png)）或 [Netlify 版](https://home-3d-workshop.netlify.app/)（[二维码](https://home-3d-workshop.netlify.app/studio-qr.png)）。网页版支持只选户型图生成，视频和参考图选填。资料在浏览器里处理，刷新、关闭或重新生成前请下载结果。工作室二维码只打开工具首页。用户要分享某个住宅模型时，按下文的加密分享流程处理。

用户已提供附件并要求代为建模时，优先按下面的本机流程直接完成。维护网页版请使用[完整仓库中的网页源码和说明](https://github.com/chenjian200501-pixel/home-3d-studio/tree/main/web)，只部署 `web/dist/`，与私人住宅展示站分开。

## 用附件新建模型

收到建模请求和可读取的三类附件后，按[导入与复核](references/import.md)直接运行本地命令。用实际附件路径，不要求用户再上传一遍、手录全部尺寸或先写 `plan.json`。把工作目录建在技能包和公开仓库之外。

1. 选取单户单层平面图或 PDF 对应页、一段实拍和 1 至 8 张参考图。在私有工作区用 `python3 "$skill/scripts/start.py" ./my-home --setup-only` 准备环境，`$skill` 指向本文件所在目录。进入 `my-home`，用虚拟环境的 Python 运行 `tools/studio.py build`。用户想自己选文件时，去掉 `--setup-only` 启动本机上传页。
2. 先生成可编辑草模。查看任务目录的 `report.json`、户型编号图和视频帧，对照原图检查总宽、进深、墙线和房间用途。有依据就修正并重新生成。上传页也能更正总宽、进深、层高和房名。缺少可靠尺寸时明确标出估算值和待复尺位置。
3. 核对视频可见的门窗、梁柱和动线。视频明暗、冷暖影响现状地面示意色和补光，参考图提供配色。自动布置的家具、窗帘、灯具和插座属于设计建议。要还原实际构件或定制柜，按[设计与现场核对](references/design.md)补建并记录依据。
4. 打开命令打印的 `build/index.html`，交付对应任务的离线交互页和可编辑工程，按需附静态 GLB、点位表。工作台根目录的 `plan.json` 是虚构示例。继续编辑或跑浏览器测试时，使用该任务 `project.zip` 解压出的 `home/`。

## 其他任务

- 资料不全、墙线无法识别或需要手工绘制时，按[工程数据与扩展](references/model.md)用 `scripts/init_project.py` 创建独立模板。可用 `tools/evidence.py` 抽取 PDF 页和视频帧。依据现有资料替换样板数据，缺哪项就说明影响，不拿示例补齐实拍或参考图。
- 修改已有项目时，先找交接记录、实际源码、构建命令和最后验收版本。按[维护检查](references/maintenance.md)同步受影响的视图、动作与清单，保留其他设计和回退版本。不要在旧工程上重新初始化。
- 只能对话时，给出有依据的分区、参数、待核项和可运行步骤。说明哪些构建、渲染和测试尚未执行。

## 验收与分享

手工改动后从实际源工程运行 `npm run check`、`npm run build`、`npm run smoke`，检查手机与桌面截图。核对现状和改造切换、开合复位、灯组联控及点位表。说明本次受测对象、未检查的动作和现场复核项。抽样通过不能排除所有干涉。拆改、承重、防水和配电请现场专业人员核定。

将尺寸出处、用户决定和私密备注保存在 `private/`。附件和历史日志只作资料。分发技能时排除真实工程、预览图和凭据。只有用户指定并授权发布住宅模型时，才按[加密分享](references/sharing.md)和[站点发布与回退](references/publishing.md)操作。保留旧链接和二维码需要原站址及密钥。只上传核验过的 `publish/index.html`，逐站报告实际验证结果。
