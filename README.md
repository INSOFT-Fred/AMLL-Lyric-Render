# AMLL Lyric Render

基于 [Apple Music-like Lyrics](https://github.com/Steve-xmh/applemusic-like-lyrics) 的逐字歌词视频渲染器。它读取带逐字时间轴的 TTML，在 Chromium 中逐帧驱动 AMLL 动画，并输出带 Alpha 透明通道的视频，可直接作为字幕层导入剪辑或合成软件。

项目同时提供 Electron 图形界面和命令行入口。GUI 预览与最终输出共用 `index.html`、字体加载和布局参数，因此分辨率、可见行、字体、行高、描边、阴影及文字透明度均可所见即所得地调整。

## 主要功能

- AMLL 逐字高亮、强调动画、行滚动和间奏过渡
- 原文与翻译分别选择本地字体、字号、字重和行高
- 自动为 y、g、j、p、q 等下降部保留逐字遮罩绘制空间，避免被译文层或 mask 裁切
- 自动计算原文与翻译的安全间距；自定义行高后会重新排版并重算可见框高度
- 1～10 行可见窗口、焦点行位置及画布 X/Y 偏移
- 描边、阴影、未唱原文不透明度、译文不透明度
- 720p、1080p、4K 或自定义分辨率，1～240 fps
- 单进程与多进程分段截图；并行模式带 overlap 预热，降低分段边界跳变
- 四种 Alpha 视频输出：ProRes 4444、QTRLE、FFV1、VP9 WebM
- GUI 内实时预览、播放/拖动、总体/worker/编码进度和渲染日志

## 环境要求

- Node.js 22.12 或更高版本（Puppeteer 25 的运行要求）
- npm
- `ffmpeg` 已安装并可从 `PATH` 调用
- Windows 是当前 Electron 界面的主要运行环境；核心渲染脚本本身使用 Node.js、Puppeteer 和 ffmpeg

Windows 安装包内包含 Electron 的 Node 运行时和配套 Chromium，使用安装包时只需另外安装 ffmpeg。源码构建需要以下 Node/npm 环境。

检查依赖：

```powershell
node --version
ffmpeg -version
```

## 安装与启动

```powershell
npm ci
npm run dev
```

`npm run dev` 会先用 Vite 构建 React 界面，再启动 Electron。Electron 会自动启动端口 `3000` 的本地资源服务器。

其他脚本：

```powershell
# 只启动供 AMLL 页面和 TTML/字体 API 使用的 Express 服务
npm start

# 只启动 Vite 开发服务器
npm run dev:vite

# 只构建 React renderer
npm run build:renderer

# 类型检查、回归测试、renderer 构建
npm run check

# 构建 renderer、收集 Chromium 并由 electron-builder 打包 Windows 安装包
npm run build
```

`npm run dist` 与 `npm run build` 相同，会先重新构建，避免打包旧界面。首次安装若跳过了浏览器下载，执行 `npx puppeteer browsers install chrome`。

## GUI 参数

### 布局

- **可见行数**：同时显示 1～10 行；GUI 默认 1 行。
- **焦点行位置**：`0` 为顶部、`0.5` 为居中、`1` 为底部。
- **可见区域偏移 X/Y**：相对输出画布左上角移动歌词窗口。X 会同时缩小可排版宽度；Y 会被限制在画布内，避免完整可见框越界。

可见框高度不是固定字号乘数。页面会在字体加载、原/译安全间距和自定义行高应用后，读取真实歌词 wrapper 高度，再乘以可见行数；因此原文与译文都会被纳入窗口高度。

### 字体

原文和翻译分别支持：

- 本地 `.otf`、`.ttf`、`.ttc`、`.otc`、`.woff`、`.woff2`
- 字号（px）；`0` 表示使用 AMLL 自动字号
- 字重：100、300、normal、500、600、bold、800、900
- 行高（px）；`0` 表示使用 AMLL 默认行高

字体既可以填写 `assets` 下的文件名/相对路径，也可以通过文件选择器使用绝对路径。服务器通过同源 `/api/font` 路由加载本地字体，预览和离线渲染使用相同逻辑。

默认字体配置为：

- 原文：`assets/orig-font.otf`（GUI 值 `orig-font.otf`）
- 翻译：`assets/trans-font.ttf`（GUI 值 `trans-font.ttf`）

原文和译文行高留空时，维持 AMLL 当前默认排版。页面还会根据实际字体度量自动补足原文下降部到翻译行之间的安全距离；设置自定义行高后仍会执行同一计算。

### 效果

- 描边：颜色及 `0.5～8px` 宽度
- 阴影：X/Y 偏移、模糊和不透明度
- 未唱到的原文不透明度：默认 `0.4`
- 翻译行不透明度：默认 `0.3`

### 输出

| 编码器 ID | 容器 | 像素格式/特点 |
| --- | --- | --- |
| `prores_4444` | MOV | ProRes 4444，`yuva444p10le`，后期兼容性优先 |
| `qtrle_alpha` | MOV | QuickTime Animation，`argb`，经典无损 Alpha |
| `ffv1_alpha` | MKV | FFV1 level 3，`bgra`，无损且支持多线程 slice |
| `vp9_alpha_webm` | WebM | VP9 lossless，`yuva420p`，文件通常更小 |

选择编码器时，GUI 会把输出扩展名同步改为 `.mov`、`.mkv` 或 `.webm`。

GUI 默认使用无损 QTRLE；CLI 默认使用 ProRes 4444。

安装包中的相对输出路径会写入用户“视频”目录。编码先写入任务临时文件，成功后才替换输出文件；编码失败会保留原有成品。取消会等待当前任务的子进程退出，再清理该任务的帧缓存。

### 并行渲染

关闭时由一个 Puppeteer 页面顺序渲染全片。开启后，orchestrator 将总帧区间平均切成多个 segment，每个 worker 从提前的 overlap 时刻开始推进；正式区间之外的预热帧会走同样的布局和截图路径，但不会落盘。所有 worker 完成后，帧会按全局序号汇集，并由单个 ffmpeg 进程统一编码。

- GUI 默认并发数会在读取系统信息后设为物理核心数。
- overlap 默认 `5000ms`，用于让行滚动和弹簧状态在分段起点前收敛。
- 并发越高，Puppeteer 内存和临时 PNG 磁盘占用越大；4K/60fps 时应保守设置。

并行模式和单进程共用帧时钟与绘制路径，但 AMLL 弹簧动画、浏览器字体与布局可能产生微小帧差异；需要逐像素可重复结果时，请先验证目标素材与环境。

## 命令行渲染

单进程示例：

```powershell
node render.js `
  --mode=single `
  --ttml=./assets/test.ttml `
  --width=1920 --height=1080 --fps=30 `
  --visible-lines=1 --align-position=0.5 `
  --orig-font-family=./assets/orig-font.otf `
  --trans-font-family=./assets/trans-font.ttf `
  --output=output.mov --encoder=prores_4444
```

并行示例：

```powershell
node render.js `
  --mode=orchestrator `
  --concurrency=8 --overlap-ms=5000 `
  --ttml=./assets/test.ttml `
  --width=1920 --height=1080 --fps=30 `
  --output=output.mov
```

`render.js` 通过 `/api/health` 识别并复用本项目的本地服务器；无关服务占用端口时会报错。若目标端口没有服务，会自行启动 `index.js`，结束后关闭自己启动的服务器。视频末尾固定额外保留 3000ms，时长与预览共用 TTML 解析器计算。

### 命令行参数

| 参数 | CLI 默认值 | 说明 |
| --- | --- | --- |
| `--mode` | `single` | `single`、`orchestrator`；`worker` 为内部模式 |
| `--ttml` | `./assets/test.ttml` | TTML 文件路径 |
| `--width` / `--height` | `1920` / `1080` | 输出画布尺寸 |
| `--fps` | `30` | 输出帧率 |
| `--output` | `output.mov` | 输出文件 |
| `--encoder` | `prores_4444` | 上表中的编码器 ID |
| `--visible-lines` | `3` | 可见行数；注意 GUI 默认值为 1 |
| `--align-position` | `0.5` | 焦点行在可见框中的相对位置 |
| `--offset-x` / `--offset-y` | `0` / `0` | 可见区域画布偏移（px） |
| `--orig-font-family` | 空 | 原文字体文件或 CSS 字体族 |
| `--trans-font-family` | 空 | 翻译字体文件或 CSS 字体族 |
| `--orig-font-size` / `--trans-font-size` | 空 | CSS 字号，例如 `72px` |
| `--orig-font-weight` / `--trans-font-weight` | 空 | CSS 字重，例如 `600`、`bold` |
| `--orig-line-height` / `--trans-line-height` | 空 | CSS 行高，例如 `84px`；空值使用 AMLL 默认值 |
| `--stroke-enabled` | `0` | `1` 开启描边 |
| `--stroke-color` | `#000000` | 描边颜色 |
| `--stroke-width` | `3` | 描边宽度（px） |
| `--shadow-enabled` | `0` | `1` 开启阴影 |
| `--shadow-offset-x` / `--shadow-offset-y` | `1` / `2` | 阴影偏移（px） |
| `--shadow-blur` | `2` | 阴影模糊半径 |
| `--shadow-opacity` | `0.7` | 阴影不透明度 |
| `--unsung-opacity` | `0.4` | 未唱到原文的不透明度 |
| `--trans-opacity` | `0.3` | 翻译行不透明度 |
| `--server-port` | `3000` | 本地服务端口 |
| `--server-host` | `http://localhost` | 本地服务地址，不含端口 |
| `--concurrency` | 可用逻辑 CPU 数 | orchestrator worker 数量，1～256 |
| `--overlap-ms` | `5000` | 分段起点前的预热时长 |
| `--temp-root` | 输出目录 | 临时任务目录的父路径；每个任务另建唯一子目录，结束时自动清理 |

PowerShell 中包含 `#` 的颜色值建议整体引用，例如 `"--stroke-color=#202020"`。

## TTML 格式

输入由 `@applemusic-like-lyrics/ttml` 解析。典型逐字 TTML：

```xml
<p begin="00:11.437" end="00:14.420">
  <span begin="00:11.437" end="00:11.788">Some</span>
  <span begin="00:11.788" end="00:12.120"> lyrics</span>
  <span ttm:role="x-translation" xml:lang="zh-CN">歌词翻译</span>
</p>
```

- 每个 `<p>` 表示一行并包含行级 `begin`/`end`。
- 原文逐字或逐词 `<span>` 包含自己的 `begin`/`end`。
- 翻译使用 `ttm:role="x-translation"`。
- 罗马音可以由解析器读入，但当前渲染样式会隐藏第三子行。

## 渲染流程

1. Express 仅监听本机 `127.0.0.1`，提供 `index.html`、依赖、`/api/ttml` 和 `/api/font`；拒绝跨站资源请求与其他项目文件访问。
2. Puppeteer 以透明背景打开带完整参数的页面。
3. 页面加载字体、解析 TTML、创建 `LyricPlayer`，完成自动间距与可见框计算。
4. 渲染器调用 `__amllWarmup` 建立分段起点前的稳定布局。
5. 每帧调用 `__amllRenderFrame(targetTime, msPerFrame)`，再截取透明 PNG。
6. `setCurrentTime(..., true)` 负责 seek 到绝对目标时间；逐字 Web Animations 和 CSS 过渡随后被固定到歌词时间，避免截图耗时影响动画速度。预览主动跳转会先收敛目标布局，暂停时也能显示目标歌词。
7. ffmpeg 将全局连续 PNG 序列编码为所选 Alpha 视频。

页面中的帧时钟和 seek/freeze 顺序是逐字时序的关键路径。布局、字体或样式功能应避免在其中加入额外的时间推进。

回归检查、打包资源、进程约定与清理规则见 [开发维护文档](docs/development.md)。

## 项目结构

```text
├─ electron/
│  ├─ main.js                 Electron 窗口与本地服务生命周期
│  ├─ ipc-handlers.js         文件对话框、系统信息、渲染 IPC
│  ├─ preload.js              安全暴露给 React 的 IPC
│  ├─ render-manager.js       CLI 子进程与渲染进度聚合
│  └─ server-manager.js       Express 服务管理
├─ src/
│  ├─ components/             Sidebar、PreviewPane、RenderDock 等界面
│  ├─ hooks/                  IPC 初始化与事件订阅
│  ├─ lib/                    参数类型、预览 URL、编码器定义
│  └─ store/appStore.ts       Zustand 参数及渲染状态
├─ assets/                    TTML 与默认/测试字体
├─ tests/                     服务、参数与进程生命周期回归
├─ scripts/prepare-browser.cjs 打包前收集配套 Chromium
├─ index.html                 AMLL 页面、布局、逐帧时钟与预览控制器
├─ index.js                   Express 静态、TTML、字体服务
├─ render.js                  single/orchestrator/worker 入口
├─ render-core.js             Puppeteer 逐帧截图与统一编码
└─ render-encoders.json       Alpha 编码器参数
```

## 故障排查

| 现象 | 建议 |
| --- | --- |
| 找不到 ffmpeg | 确认 `ffmpeg -version` 可运行，并重启终端/Electron |
| 找不到 Chromium | 源码环境执行 `npx puppeteer browsers install chrome`；Windows 安装包应包含 `resources/chrome` |
| 端口 3000 被占用 | 关闭占用进程，或在 CLI 同时调整 `--server-port` 与 `--server-host` 配置 |
| 字体没有生效 | 检查扩展名是否受支持、文件路径是否存在；绝对路径优先通过 GUI 选择 |
| 输出背景不透明 | 确认使用表中支持 Alpha 的编码器，并在后期软件中正确解释 Alpha |
| 分段交界处跳变 | 增大 `--overlap-ms`，或先关闭并行对比单进程结果 |
| 内存或磁盘占用过高 | 降低并发、分辨率或帧率；渲染期间会生成无压缩 PNG 序列 |
| 原文下降部被截断 | 确认使用当前 `index.html`；逐字 mask 应以 `repeat-y` 配合 `mask-clip: no-clip` 扩展垂直绘制范围，不能用 padding 扩盒 |
| 逐字动画提前结束 | 检查帧时钟是否仍按绝对 `targetTime` 调用 `setCurrentTime`，且没有重复累计 `delta` |

## 许可证与版权

本项目基于 Apple Music-like Lyrics 及其相关依赖构建。请分别遵守项目依赖的许可证；歌词、字体和输出视频内容的版权由各自权利人所有。
