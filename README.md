# AMLL Lyric Render

Apple Music 风格词曲同步歌词渲染器。解析 `.ttml`（Apple Music 逐字歌词）文件，利用 [AMLL（Apple Music Like Lyrics）](https://github.com/Steve-xmh/amll-ttml-demo) 引擎渲染为含透明通道的 ProRes 4444 视频，供嵌入其他视频作为歌词字幕层。

---

## 目录

- [用法速览](#用法速览)
- [架构概述](#架构概述)
- [启动服务器](#启动服务器)
- [渲染视频](#渲染视频)
- [完整参数参考](#完整参数参考)
  - [服务器参数](#服务器参数)
  - [渲染参数](#渲染参数)
  - [页面 URL 参数](#页面-url-参数)
- [TTML 文件要求](#ttml-文件要求)
- [字体配置](#字体配置)
- [输出格式](#输出格式)
- [工作原理](#工作原理)
- [GUI 集成接口](#gui-集成接口)
- [故障排查](#故障排查)

---

## 用法速览

```bash
# 1. 下载依赖
npm install

# 2. 启动服务器（保持运行）
node index.js --port=3000

# 3. 另一终端渲染歌词视频
node render.js --ttml=./assets/test.ttml --visibleLines=3
```

---

## 架构概述

```
┌─────────────────────────────────────────────────────────┐
│  node index.js                                         │
│  ┌──────────────────────────────────────────────────┐  │
│  │  Express 静态服务器  (端口 3000)                   │  │
│  │  · 提供 index.html 和静态资源                      │  │
│  │  · /api/ttml?path=<path>  返回 .ttml 歌词          │  │
│  └──────────────────────────────────────────────────┘  │
│                      ▲ HTTP                            │
│                      │                                 │
│  ┌──────────────────────────────────────────────────┐  │
│  │  node render.js                                   │  │
│  │  · Puppeteer 打开无头 Chrome                      │  │
│  │  · 打开携带所有参数的 URL                          │  │
│  │  · 逐帧: setCurrentTime + update + screenshot      │  │
│  │  · ffmpeg 合成 ProRes 4444                        │  │
│  └──────────────────────────────────────────────────┘  │
│                                                         │
│  ┌──────────────────────────────────────────────────┐  │
│  │  frames_cache/ (临时 PNG 序列)                     │  │
│  │  每帧一个 1920x1080 PNG（透明背景）                 │  │
│  └──────────────────────────────────────────────────┘  │
└─────────────────────────────────────────────────────────┘
```

**通信方式**：render.js 构建一个包含所有参数的 URL，用 Puppeteer 打开。页面从 `window.location.search` 读取参数，包括 `.ttml` 文件路径、显示行数、字号等。渲染期间，render.js 通过 `page.evaluate()` 直接调用页面内的 `window.__amllRenderFrame(timeMs)` 逐帧驱动。

---

## 启动服务器

```bash
node index.js [--port=3000] [--ttml=./assets/test.ttml]
```

服务器提供：

- 静态文件（`/`, `/node_modules/`, `/assets/`, `/shims/`）
- **`GET /api/ttml?path=<path>`** — 返回指定 `.ttml` 文件内容。`path` 可选，默认使用 `--ttml` 指定的路径。如果文件不存在返回 404。

服务器运行时，可以在浏览器直接打开 `http://localhost:3000` 预览歌词，或在 URL 上加参数测试效果：
```
http://localhost:3000/?visibleLines=5&ttmlPath=./assets/test.ttml
```

---

## 渲染视频

```bash
node render.js [--flag=value ...]
```

无参数时使用默认值渲染 `assets/test.ttml`，输出 `output.mov`（1920x1080, 30fps, 3 行可见）。

**完整示例**：

```bash
node render.js \
  --width=1920 \
  --height=1080 \
  --fps=30 \
  --output=my_lyrics.mov \
  --ttml=./assets/test.ttml \
  --visible-lines=3 \
  --orig-font-size=1.2em \
  --trans-font-size=0.7em \
  --server-port=3000
```

---

## 完整参数参考

### 服务器参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--port` | `3000` | HTTP 侦听端口 |
| `--ttml` | `./assets/test.ttml` | 默认 TTML 文件路径（`/api/ttml` 无 `path` 参数时使用） |

### 渲染参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--width` | `1920` | 视频宽度（像素） |
| `--height` | `1080` | 视频高度（像素） |
| `--fps` | `30` | 输出视频帧率 |
| `--output` | `output.mov` | 输出视频文件路径 |
| `--ttml` | `./assets/test.ttml` | 被渲染的 .ttml 歌词文件路径（相对项目根） |
| `--visible-lines` | `3` | 画面中同时显示的歌词行数 |
| `--orig-font-size` | (AMLL 默认) | 原歌词字号，例 `1.5em` `20px` |
| `--trans-font-size` | (AMLL 默认) | 翻译歌词字号，例 `0.7em` `14px` |
| `--orig-font-weight` | (AMLL 默认) | 原歌词字重，例 `bold` `600` |
| `--trans-font-weight` | (AMLL 默认) | 翻译歌词字重，例 `normal` `400` |
| `--server-port` | `3000` | Express 服务器端口 |
| `--server-host` | `http://localhost` | Express 服务器地址（含协议） |

### 页面 URL 参数

以下参数可直接通过浏览器 URL 传递，用于手动预览：

```
http://localhost:3000/?visibleLines=5&ttmlPath=./assets/test.ttml&origFontSize=1.5em
```

| 参数 | 说明 |
|------|------|
| `visibleLines` | 可见行数，默认 `3` |
| `ttmlPath` | TTML 文件相对路径，传递给 `/api/ttml?path=` |
| `origFontSize` | 原歌词字号 CSS 值 |
| `transFontSize` | 翻译歌词字号 CSS 值 |
| `origFontWeight` | 原歌词字重 CSS 值 |
| `transFontWeight` | 翻译歌词字重 CSS 值 |

---

## TTML 文件要求

必须包含 Apple Music 风格的逐字时间轴（word-level timing），形如：

```xml
<p begin="00:11.437" end="00:14.420">
  <span begin="00:11.437" end="00:11.788">「</span>
  <span begin="00:11.788" end="00:11.943">ね</span>
  ...
  <span ttm:role="x-translation" xml:lang="zh-CN">翻译文本</span>
</p>
```

- 每个 `<p>` 是一行歌词（支持翻译子元素）
- 每个 `<span>` 是一个字符或词（含 begin/end 毫秒级时间）
- 翻译歌词用 `ttm:role="x-translation"` 标记

支持 AMLL 项目 `@applemusic-like-lyrics/ttml` 的所有格式。

---

## 字体配置

项目内置两个自定义字体文件，通过 `@font-face` 加载：

| 字体族 | 文件 | 用途 |
|--------|------|------|
| `AMLL-Orig` | `assets/orig-font.otf` | 原歌词 |
| `AMLL-Trans` | `assets/trans-font.ttf` | 翻译歌词 |

可通过 `--orig-font-size` / `--trans-font-size` 等参数调整字号，字重默认 `normal`。

如需使用其他字体，将字体文件放入 `assets/` 目录，修改 `index.html` 中的 `@font-face` 声明即可。

---

## 输出格式

- **视频编码**：Apple ProRes 4444 (`prores_ks` profile)
- **像素格式**：`yuva444p10le`（10-bit YUV + 完整 Alpha 通道）
- **容器**：QuickTime MOV
- **尺寸**：由 `--width` / `--height` 指定（默认 1920×1080）
- **内容**：歌词字幕为纯白色，其余区域完全透明（Alpha=0）

此格式可在任意支持 ProRes 的剪辑软件（Final Cut Pro, DaVinci Resolve, Premiere Pro）中直接作为字幕层叠加到其他视频上。

---

## 工作原理

### 高层面

1. **Express 服务器** 提供所有静态资源和 TTML API
2. **render.js** 启动 Puppeteer 无头 Chrome，打开配置好的页面 URL
3. 页面加载 AMLL 引擎，解析 TTML，初始化 `LyricPlayer`，触发 `__amllReady` 信号
4. render.js 收到 `__amllReady` 后暂停页面的 auto-play 帧循环
5. **逐帧循环**（共 `ceil(duration * fps)` 帧）：
   - `page.evaluate()` → 调用 `window.__amllRenderFrame(t)`：
     - `player.setCurrentTime(t, true)` — 精确跳转（`isSeek` 阻止 AMLL 内部壁钟 delta 计算）
     - `player.update(16)` — 极小弹簧收敛
     - `resizeMask()` — 重算可见区域高度
     - `requestAnimationFrame` — 等待 PixiJS 渲染到 canvas
   - `page.screenshot({ omitBackground: true })` — 截取透明 PNG
6. 所有帧完成后 `ffmpeg` 合并为 ProRes 4444 视频

### 时间轴同步

逐字歌词的"擦除"动画由 AMLL 的 `setCurrentTime` 直接控制 —— 设定时间 → 对应字符被标记为"已唱"或"未唱" → PixiJS 渲染对应的不透明度。`isSeek=true` 确保 AMLL 不根据**两次调用之间的壁钟间隔**推算动画进度，从而消除"逐字动画过快 / 换行过慢"的 bug。

### 透明通道

- 无头 Chrome 启动时加 `--default-background-color=0`（透明）
- `page.screenshot({ omitBackground: true })` 输出含 Alpha 的 PNG
- `ffmpeg` 用 `-pix_fmt yuva444p10le` 保留 Alpha

---

## GUI 集成接口

如果你计划开发 GUI 前端，以下是各层的稳定接口：

### 1. 服务层 API

| 端点 | 方法 | 参数 | 返回值 |
|------|------|------|--------|
| `GET /` | HTTP | 无 | `index.html`（歌词预览页） |
| `GET /api/ttml` | HTTP | `path`（可选，默认由 `--ttml` 指定） | `application/xml` 歌词内容 |
| `GET /<任意静态文件>` | HTTP | — | `node_modules/`, `assets/`, `shims/` 下的文件 |

页面 URL 支持所有[页面 URL 参数](#页面-url-参数)，GUI 可以直接构造 URL 打开以供预览，或交给 `render.js` 做批量渲染。

### 2. 页面 JS 全局接口

页面初始化完成后暴露以下全局变量和函数供 `page.evaluate()` 调用：

| 接口 | 类型 | 说明 |
|------|------|------|
| `window.__amllReady` | `boolean` | 页面初始化完毕（AMLL 引擎 + 首帧布局完成） |
| `window.__amllStartTime` | `number` | 歌词第一行开始时间（ms） |
| `window.__amllRenderFrame(t)` | `function` | 渲染第 `t` 毫秒的歌词帧 |
| `window.__amllPauseAutoPlay()` | `function` | 暂停 auto-play 帧循环（渲染截图前调用） |
| `window.__amllResumeAutoPlay()` | `function` | 恢复 auto-play 帧循环 |

### 3. 渲染管线接口

`render.js` 是独立脚本，GUI 可通过 `child_process.spawn('node', ['render.js', '--flag=value', ...])` 调用。所有参数通过 `--flag=value` 风格传递。进程输出为控制台日志，错误码非零表示失败。

### 4 扩展点

- **新的页面参数**：在 `index.html` 的 URL params 解析块中添加新变量，在 `render.js` 的 CLI args 解析和 `buildPageUrl()` 中添加对应参数即可
- **新的字体**：添加 `@font-face` 声明到 CSS，用 JS 注入对应 CSS selector 的覆盖
- **新的编码格式**：修改 `render.js` 中的 ffmpeg 命令（目前已用 `execSync` 封装，可直接替换）

---

## 故障排查

| 现象 | 可能原因 | 解决 |
|------|----------|------|
| `[PAGE] Failed to load resource: 404` | favicon 缺失 | 忽略，不影响功能 |
| `[PAGE] realStart is not defined` | 页面 JS 变量声明遗漏 | 检查 `index.html` 的 `function tick()` 作用域 |
| `[render] ✗ render frame 0: Error` | `__amllRenderFrame` 未定义 | 确认服务器运行中，页面正确加载 |
| `ffmpeg` 合并失败 | 未安装 ffmpeg 或不在 PATH | `brew install ffmpeg` / `winget install ffmpeg` |
| 逐字动画速度与换行不一致 | `setCurrentTime` 缺少 `isSeek=true` | 检查 `__amllRenderFrame` 实现 |
| 视频背景不透明 | `screenshot` 缺少 `omitBackground` | 确保 `page.screenshot({ omitBackground: true })` |
| 截图太慢（avg > 200ms） | 软件渲染 / 高分辨率 | 尝试去掉 `--disable-gpu`（目前代码已默认移除） |

---

## 许可证

本项目基于 [AMLL（Apple Music Like Lyrics）](https://github.com/Steve-xmh/amll-ttml-demo) 构建，遵循其开源许可证。视频输出内容和歌词文件版权归原作者所有。