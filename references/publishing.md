# 发布与维护

所有命令从项目根目录运行。需要 Python 3.10 或更高版本。用 `gh auth login` 或 `netlify login` 在本机授权相应的 CLI。让用户在平台页面完成登录。凭证由 CLI 管理。

## 选择目标

先确认用户授权的范围。制作本地模型、生成分享包或测速本身都不包含公开发布。用户已明确要求同步到指定站点时，沿用该授权和既有地址。新增平台、改变可见性、覆盖另一个项目或付费需另有授权。

1. 接手旧项目，先保留原 URL、密钥、二维码、可回退的加密版本及两个平台的版本记录。已有发布流程可继续使用。改用此工具时，按[分享打包](sharing.md)导入原链接，在新目录生成本工具格式的发布页。原站使用其他解密方式时，先验证兼容性。
2. 首次建站时先选用空白的专用站点。Netlify 可用手动部署上传一个只含无敏感信息的占位 `index.html` 的空目录，认领并确认稳定的站点名、归属和公开权限。GitHub 可在专用仓库的发布分支根目录放同类占位首页，在 Settings → Pages 选从该分支的根目录发布。只在已获授权时执行这些外部操作。不要推送整个工作目录。
3. 记录稳定 HTTPS 地址。Netlify 用站点设置中的 Project ID 和主地址，避开临时预览域名。Pages 使用平台返回的地址，保留仓库路径和末尾斜线。按[分享打包](sharing.md)为授权的地址生成同一个加密页。
4. 建立 `private/deploy.json`，按实际目标替换下列虚构值。可删去不用的站点。这里的地址只写基础网址，不能带查询串或片段。

```json
{
  "github": {
    "repo": "example-owner/room-demo",
    "branch": "main",
    "url": "https://example-owner.github.io/room-demo/"
  },
  "netlify": {
    "id": "00000000-0000-0000-0000-000000000000",
    "url": "https://room-demo.netlify.app/"
  }
}
```

这个脚本只更新手动部署的 Netlify 静态站和默认域名下的 GitHub Pages 根目录分支。GitHub 分支只允许 `index.html` 和可选的 `.nojekyll`。Netlify 生产部署会替换整站，须先在控制台确认站内没有其他内容。自有域名、Pages 工作流、Git 自动部署或多文件站点应沿用原流程，防止改错目录或触发重复部署。

## 复核后逐站发布

先把上次验收的源码、离线页、加密页和配套私密配置另存到项目外的受限备份。改完模型并重建离线页后，运行 `node tools/share.mjs` 重新打包一次。双站共用同一份产物。

```sh
node tools/share.mjs --check
python3 tools/release.py
python3 tools/release.py github --check
python3 tools/release.py netlify --check
```

前两条仅离线检查。后两条读取对应平台的站点和版本。核对目标地址、远端版本与 `private/releases.jsonl` 最近的已验收版本。首次运行时和平台控制台、仓库记录比对。GitHub 版本是首页的文件对象 SHA，Netlify 版本是已上线的 deploy ID。若有他人更新，先查清差异，保留对方修改。不要直接把新值作为覆盖依据。

有发布授权且核对无误后，把对应的版本和本地 SHA-256 代入下列命令。一次只更新一个站，核验后再更新另一个。

```sh
python3 tools/release.py github --publish --expect REVIEWED_BLOB_SHA --sha256 REVIEWED_PAGE_SHA256
python3 tools/release.py netlify --publish --expect REVIEWED_DEPLOY_ID --sha256 REVIEWED_PAGE_SHA256
```

每次只提交一次。脚本在写入前再读一次远端状态。GitHub 要求旧文件 SHA 相符，Netlify CLI 缺少原子条件更新，安排单人发布且避免并发。提交后最多回读 15 次，间隔 5 秒，单次网络超时 10 秒。脚本把尝试、已提交和已验证状态分别记在 `private/releases.jsonl`，保留原始收据供核查。

## 验收和回退

- 若脚本超时或只记录到 `attempt`、`submitted`，先检查平台部署历史。GitHub 看提交、Pages 构建和缓存，Netlify 看站点权限、项目 ID 与已发布部署。只重试匿名读取，分别运行 `python3 tools/release.py github --verify` 和 `python3 tools/release.py netlify --verify`。仅一端失败时保留另一端的成果。不要自动反复提交。
- 匿名检查只请求基础网址，核对 HTTP 200 和密文。若密文一致但页面不同，检查差异是否来自平台插入的脚本或其他改写，排除异常后再使用真实链接。使用未登录的浏览器分别测试旧二维码和新版本，确认无片段时出现提示，完整链接能看到新版模型，手机触控、柜门、灯控和房间深链能用。用户要比较访问速度时，记录测试网络、地点、时间和多次冷启动结果。异地结果不能代表国内所有网络。
- 回退也会改变线上内容。仅在有相应授权后，检查当前版本仍为待撤回版本。Netlify 由控制台重新发布上次验收的部署，GitHub 仅恢复上一版首页并创建新提交。也可在独立目录恢复成套备份，用同样的检查和发布流程回退。回读旧密文并实际扫码，记录回退版本。若分享密钥已泄漏，单纯回退不能取消旧链接的访问权，应先与用户确认停用范围和换码计划。
