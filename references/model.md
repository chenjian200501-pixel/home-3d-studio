# 用模板创建工程

先找到包含 `SKILL.md` 的目录。模板由 `assets/starter/`、`scripts/` 提供。将新工程放到技能目录之外，路径有空格时加引号。以下命令只在本机生成文件。初始化无需下载依赖，首次 `npm ci` 需要访问 npm 仓库或本地缓存。

```sh
python3 scripts/init_project.py ../my-home
cd ../my-home
npm ci
npm run check
npm run build
npm run smoke
```

环境用 Python 3.10+、Node.js 22 和 npm。测试需要能运行 WebGL 2 的 Chrome 或 Chromium。脚本会寻找 Playwright 已有的 Chromium 和本机 Chrome，也可通过 `BROWSER_PATH` 指向可执行文件。缺少浏览器可在工程里执行 `npx playwright-core install chromium`。出现没有 WebGL 的空白页时先检查浏览器硬件加速、驱动和页面错误。手机布局模拟不代表真实设备已经验收。

## 抽取图纸与视频

将有权使用的本地资料保存在 `private/`，需要的源文件和选择参数成对传入。PDF 从第 1 页起算，视频按秒。仅抽取一类时删去另一对参数。

```sh
python3 tools/evidence.py --batch survey --pdf private/floor.pdf --pages 1,2 --video private/walk.mp4 --times 0,3.5,12
```

PDF 需要 Poppler 的 `pdftoppm`、`pdftotext`，视频需要 FFmpeg。结果在 `private/evidence/survey/`。查看 PNG 原图并核对文字提取结果。扫描件文字为空时用本地 OCR 辅助读数。在 `index.json` 里补房间、尺寸、置信度和备注。新批次换名，保留原始证据。脚本不会自动推断墙长或完成设计。没有工具时用用户提供的带页码截图和视频帧，同样记录出处。

## 修改入口

从 `plan.json` 开始，虚构示例可随时替换。原点取平面西北参考点，X 向东、Y 向南、Z 从完成地面向上，单位毫米。无实际朝向时写清楚图上方向。三维引擎与 GLB 使用米制 Y 向上，位置转换为 `[x,z,y]/1000`。标高和尺寸不混用。房间边界仅用于取景、平面底图及显示净尺寸，墙、梁、门窗和家具都需要用构件建立。

| 字段 | 含义和约束 |
| --- | --- |
| `version, title, caption` | 版本填 1，标题与副标题会显示。公开版使用无地址名称 |
| `rooms[]` | 每间房有 `id,name,bounds`。边界用 [西,北,东,南]。不规则房间另建轮廓并改净尺寸标注 |
| `palette` | 材质代号到六位十六进制颜色。扩展粗糙度、纹理、UV 时改 geometry.mjs |
| `parts[]` | `id,at,size,mat` 分别为稳定编号、中心 [x,y,z]、[宽,深,高]、材质代号。可选 `shape` 为 box、ball 或 cylinder，圆角盒用 `round` 指半径 |
| `phase, cut, roof` | 构件可选属性。阶段为 both、existing、design，默认共用。网页剖切隐藏 cut 和 roof，静态 GLB 默认保留 cut、隐藏 roof。只作视觉剖切，核对碰撞用完整构件 |
| `actions[]` | `id,name,type`。把同一扇门和把手的 `action` 设为同一动作编号。hinge 用 `pivot:[x,y]` 和 `degrees`，从上看正值顺时针。slide 用 `delta:[dx,dy,dz]`。curtain 沿 X 方向绕 `pivot` 缩放至 `scale` 倍 |
| `against` | hinge、slide 内的障碍清单。可列构件编号或另一个动作的编号。后者按对方静止在初始位置计算，不要漏掉床柱、台面、拉手和门框 |
| `circuits[]` | `id,name,kelvin,fixtures`。每盏用 [x,y,z,半径]。示例将发光圆盘和点光源近似为一盏灯，异形灯和真实配光另建 |
| `stations[]` | `id,name,at,face,keys`。按键从左至右写灯组编号，多处控制共用一个编号。面法向填 N、E、S 或 W，点位中心略离开墙面 |
| `outlets[]` | `id,name,at,face,count`。count 为实际插位数，中心标高从完成面算。特殊面板按实物调整开孔和外廓 |
| `presets` | 场景名到“灯组编号 → 亮度百分比”的映射。省略的组关闭，第一组场景用于初始预览 |

编号用字母开头，后接字母、数字、下划线或短横线，显示名可以用中文。新增房间时同步补构件和面板，保留暂时不用的数组为空数组。项目源数据会嵌入网页，勿把私人备注、原视频、门牌或云盘链接放进 `plan.json`。

例如需要让书桌和门边都能控制层板灯，在 `circuits` 增加 `{"id":"shelf","name":"层板灯","kelvin":3000,"fixtures":[[6050,270,1830,42]]}`，将 `"shelf"` 加到示例面板 C、D 的 `keys`，按需要给“办公”场景增加 `"shelf":60`。把圆盘改为灯带时在 `geometry.mjs` 替换灯体，并同步二维符号和光源采样。

## 检查、扩展和交付

- `npm run check` 校验编号、尺寸、材质、动作、灯组引用和受测对象。开门每步至多 1°，平移至多 5 毫米。检测用高度重叠与平面分离轴，圆、球和圆角也按外接盒计算，接触不计穿透。报告的是抽样构件对数。未指定的障碍、窗帘、面板、插头、所有家具静态互撞和多个动作的组合都需另查，具体方法见[设计复核](design.md)。
- 例中沙发与背柜一起移动。将测试副本中 `tabletop` 的 Y 临时改成 1890 毫米，可复现初始位置重叠。恢复到 1590 再检查。改实房时一起移动桌腿、台面和摆件，按现场尺寸复查通行余量。
- `npm run build` 先检查，再由 Three.js 和 esbuild 生成 `build/index.html`、改造初始姿态的静态 `build/model.glb` 和 `build/points.csv`。导出后按人面对各面板时的视角核对 GLB 按键顺序。只有 HTML 支持交互。浏览器用 `?view=home`、`?view=moves`、`?view=lights`、`?view=power` 进入不同页签。URL 查询串放到密钥片段前。
- `npm run smoke` 在离线浏览器中试切阶段、单击各运动项、复位、逐键切换并从另一面板关灯、检查其他灯组与点位，截图保存在每次新建的 `private/test-*/`。查看画面，有遮挡、错位或穿模就修数据。封装后用 `npm run smoke -- --sealed` 用所有已生成链接逐个测试本机加密入口。自定义 UI 或路由时更新 `tools/smoke.mjs`。
- `geometry.mjs` 负责几何和运动原点，`viewer.mjs` 管视角、切换、取景和示意平面，`template.html` 管排版，`check.mjs` 做校核，`build.mjs` 输出。用这一层次扩展柜内剖切、转角柜、移动电视路径和多房间灯光。窗帘现为单向伸缩示意，沙发按指定行程往返。实现自由摆放时用地面拾取、组合变换、转角扫掠和复位。大量灯组按可见房间和影响半径分批计算。
- 需要给工人对照时，由相同编号生成平面图、立面和按键顺序表。PDF 按页检查字形、比例、缩放、遮挡与标注，另附待确认项。不要把模板的矩形房间投影直接作为施工图。
