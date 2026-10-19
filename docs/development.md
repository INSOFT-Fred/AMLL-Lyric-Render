# 开发与维护

## 验证

使用 Node.js 22.12+，按锁文件安装依赖：

```powershell
npm ci
npm run check
npm audit --omit=dev
```

`check` 包含前端及 Vite 配置类型检查、Node 内置测试和生产 renderer 构建。测试重点覆盖非法/零值参数、分段帧区间、TTML 重叠时间、服务身份、本地文件路由、失败输出保护、进程取消及资源清理。需要 ffmpeg 的编码回归在未安装 ffmpeg 时会跳过，提交渲染相关修改前应确保本机已安装并实际执行。

修改动画、布局、编码器或进程管理时，还需用短 TTML 分别运行 single 和两 worker 的 orchestrator，检查帧数、Alpha、歌词时序和分段边界。浏览器动画可能存在微小帧差异，不能只检查进程退出码，也不能将共用代码路径视为逐像素一致的保证。

已提供真实渲染回归（约半分钟，需要 Chromium、ffmpeg、ffprobe）：

```powershell
$env:AMLL_RENDER_SMOKE = '1'
node --test tests/render-smoke.test.js
$env:AMLL_RENDER_SMOKE = $null
```

两个真实回归覆盖含间奏的 90 帧素材、单进程/三 worker 解码帧哈希对比、四种编码的透明通道、worker 初始化失败时停止其他进程与缓存回收。默认 `npm test` 跳过这两项，避免普通检查依赖浏览器和编码器。

2026-10-19 完成的验证：19 项常规回归、2 项真实渲染回归全部通过；90 帧样例的 single 与三 worker 解码帧哈希一致。源码 Electron 和 Windows 解包应用均完成预览就绪、单片输出、并行取消、缓存清理及服务停止/重启检查；暂停后跳转的截图显示原文和翻译。Windows 安装向导未在此检查中执行。

## 依赖审计

2026-10-19 验证时，`npm audit --omit=dev` 为 0 项。完整审计仍有 Tailwind CSS 3 构建链的 7 条关联报告（5 高、2 中），涉及 `braces`、`postcss-selector-parser` 及其上游构建依赖；这些模块不进入应用的生产依赖目录。全面修复需要另行迁移 Tailwind 4，并对样式做视觉回归，不能直接执行 `npm audit fix --force` 后视为完成。

`@electron/get@3` 的定向 `global-agent@4.1.3` override 用于移除旧日志格式化依赖的漏洞链；升级 electron-builder 后应重新核对能否移除。代理使用自签名证书的构建环境需配置可信 CA。

## 生命周期约定

- Electron 主窗口通过 preload 的通道白名单调用 IPC；主进程只接受主窗口主 frame 的请求。
- 预览使用隔离的本地 webview；导航、服务停止与组件卸载时要作废旧轮询并释放监听。
- React 参数保存在单一 Zustand store；旧组件、重复 IPC 常量与示例歌词不要恢复为并行实现。
- 子进程使用当前 Node/Electron 可执行文件。Electron 启动 Node 脚本时继承 `ELECTRON_RUN_AS_NODE`，避免依赖用户的 PATH 中存在 Node。
- worker 只生成帧；全部 worker 成功且帧完整后才汇集、编码。按行解析子进程进度，不能假设一个 stdout chunk 就是一条事件。
- 每个任务拥有唯一临时目录。成功、失败、取消只清理自己的目录；取消需等待进程树关闭，期间不能启动下一任务。
- 编码成功后才发布输出文件，失败不能覆盖已有成品。TTML 时长计算复用页面使用的解析库。
- 服务启动与复用都检查 `/api/health` 的 `service` 标识。TTML 与字体 API 保留绝对路径支持，同时验证文件类型、Host 和请求来源。

## 打包

```powershell
npm run build
# 只验证 Windows 解包目录，不生成安装向导
npm run typecheck
npm run build:renderer
npm run prepare:browser
npx electron-builder --dir --win --x64
```

当前打包目标为 Windows x64。`prepare:browser` 将已安装 Puppeteer 对应的 Chromium 复制到忽略的 `build/chrome`，再作为 `resources/chrome` 分发。主进程为渲染子进程设置对应可执行路径。应用源文件使用普通目录，供本地服务器和 Node 子进程直接访问；不要在未验证子进程路径前开启 ASAR。

打包素材只包含默认 `test.ttml`、`orig-font.otf`、`trans-font.ttf`，避免收入个人歌词、字体和导出视频。ffmpeg 仍需用户在 PATH 中安装。

## 项目清理

`node_modules` 是开发依赖，`dist/renderer` 是当前启动所需的界面产物；保留可用构建时无需反复删除。`build`、`release`、`.vite`、日志、覆盖率和临时帧目录属于可再生成产物，均不提交。

个人工具配置 `.claude`、自行添加的 `assets` 素材与导出视频均忽略。调查、基准测试、截图比较等临时文件应放系统临时目录，结束后清理。删除旧工作树前检查未提交源码与未合并提交；存在待保留配置或删除受限时，应迁出项目并保留可恢复归档，同时修复 Git 工作树登记。
