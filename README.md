# 招聘官网变动订阅

订阅上海的 AI 产品实习与校招。首次运行记录当前匹配岗位，后续发现新岗位会给出官方链接。两条已关注的详情页也会检查每周到岗天数，演示用户每周最多能到岗三天，要求变为可满足时会保留新旧原文。

在项目上一级目录使用 PowerShell 运行。

```powershell
./job-watch/run.ps1          # 检查一次
./job-watch/run.ps1 -Show    # 查看上次检查匹配的岗位及历史提醒
./job-watch/run.ps1 -Loop    # 每小时检查，Ctrl+C 停止
node ./job-watch/verify.mjs # 运行离线集成验证
node ./job-watch/replay.mjs # 回放作品集演示案例
```

运行需要 Node.js、Python 3、Playwright 和 Microsoft Edge。首次使用时，在所用的 Python 环境里执行 `python -m pip install playwright`。如果电脑上装了多个 Python，可以用 `-Python` 指定解释器路径。

提醒写入控制台和本地 `state.json`。B 站按官网 AI 实习列表分页读取。小红书和百度读取选定招聘列表当前页。分类依据是职位标题和招聘页上的地点与招聘类型。列表读取失败或无法识别时，保留最近一次有效记录。

已有 ChangeDetection.io 时，可以通过 `CHANGEDETECTION_URL` 和 `CHANGEDETECTION_KEY` 接入。小红书、百度列表和已关注详情通过 HTML 快照 API 读取，实例需配置浏览器抓取动态页面。B 站列表继续使用后台 Edge，岗位 ID 来自官网前端读取的公开列表数据。ChangeDetection.io 本身的项目说明和 API 见 [浏览器抓取文档](https://github.com/dgtlmoon/changedetection.io/wiki/Playwright-content-fetcher) 和 [快照 API](https://changedetection.io/docs/api_v1/#tag/Snapshots)。
