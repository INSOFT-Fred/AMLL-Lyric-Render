# AMLL Lyric Render

将 TTML 逐字歌词渲染为带透明通道的 ProRes 4444 视频，动效完全还原 Apple Music 歌词界面（基于 [applemusic-like-lyrics](https://github.com/Steve-xmh/applemusic-like-lyrics)）。输出视频可直接叠加在任意视频上层作为字幕轨。

---

## 目录

- [功能特性](#功能特性)
- [环境要求](#环境要求)
- [快速开始](#快速开始)
- [命令行参数](#命令行参数)
- [并行渲染](#并行渲染)
- [TTML 文件格式](#ttml-文件格式)
- [字体配置](#字体配置)
- [输出格式](#输出格式)
- [工作原理](#工作原理)
- [项目结构](#项目结构)
- [故障排查](#故障排查)

---

## 功能特性

- 输入标准 TTML 逐字歌词文件，输出 ProRes 4444（含 Alpha 通道）`.mov` 视频
- 完整还原 AMLL 弹簧动效：逐字高亮、行滚动、入场/出场动画
- 支持自定义分辨率、帧率、可见行数、字体、描边、阴影
- **并行渲染**：多 worker 同时截图，串行 ProRes 编码，充分利用多核同时避免编码阶段内存/CPU 爆炸
- Electron GUI，实时显示总进度、各 worker 分段进度、编码阶段状态

---

## 环境要求

| 依赖 | 版本 |
|------|------|
| Node.js | ≥ 18 |
| ffmpeg | 任意版本，需在 PATH 中 |
| Electron | 33（已包含在 devDependencies） |

---

## 快速开始

```bash
# 安装依赖
npm install

# 启动 Electron GUI（推荐）
npm run dev

# 或直接命令行渲染（单线程）
node render.js \
  --ttml=./assets/your_lyrics.ttml \
  --width=1920 --height=1080 --fps=30 \
  --output=output.mov

# 并行渲染（使用全部 CPU 核心）
node render.js \
  --mode=orchestrator \
  --ttml=./assets/your_lyrics.ttml \
  --output=output.mov
```

---

## 命令行参数

### 通用参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--ttml` | `./assets/test.ttml` | TTML 歌词文件路径 |
| `--width` | `1920` | 输出宽度（px） |
| `--height` | `1080` | 输出高度（px） |
| `--fps` | `30` | 帧率 |
| `--output` | `output.mov` | 输出视频路径 |
| `--visible-lines` | `3` | 同时可见的歌词行数 |
| `--orig-font-size` | — | 原文字体大小（如 `72px`） |
| `--trans-font-size` | — | 译文字体大小 |
| `--orig-font-weight` | — | 原文字重（如 `bold`、`600`） |
| `--trans-font-weight` | — | 译文字重 |
| `--stroke-enabled` | `0` | 描边开关（`1` 启用） |
| `--stroke-color` | `#000000` | 描边颜色 |
| `--stroke-width` | `3` | 描边宽度（px） |
| `--shadow-enabled` | `0` | 阴影开关（`1` 启用） |
| `--shadow-offset-x` | `1` | 阴影水平偏移（px） |
| `--shadow-offset-y` | `2` | 阴影垂直偏移（px） |
| `--shadow-blur` | `2` | 阴影模糊半径 |
| `--shadow-opacity` | `0.7` | 阴影不透明度 |
| `--server-port` | `3000` | Express 服务器端口 |
| `--server-host` | `http://localhost` | Express 服务器地址（含协议） |

### 并行渲染参数

| 参数 | 默认值 | 说明 |
|------|--------|------|
| `--mode` | `single` | `single`（单线程）/ `orchestrator`（并行调度）/ `worker`（内部，由 orchestrator 启动） |
| `--concurrency` | CPU 核心数 | 并行 worker 数量 |
| `--overlap-ms` | `3000` | 每段预热重叠时长（ms），用于消除分段边界动画伪影 |

---

## 并行渲染

### 架构

```
Orchestrator
  ├─ 解析 TTML，将全片切分为 N 个 segment
  ├─ 并行启动 N 个 Worker（同时截图 PNG）
  │    Worker 0 → segment 0 的帧
  │    Worker 1 → segment 1 的帧
  │    ...
  ├─ 所有 Worker 完成后，串行编码每段 ProRes
  │    ffmpeg: segment-000 PNG → .mov
  │    ffmpeg: segment-001 PNG → .mov
  │    ...（每段编码完立即删除 PNG，释放磁盘）
  └─ ffmpeg concat → 最终输出
```

### Overlap 预热机制

除第一段外，每段会提前 `overlap-ms` 毫秒开始内部推进（但不截图），等待 AMLL 弹簧动效收敛到稳定状态，确保分段交界处画面无缝衔接。

**背景**：AMLL 在接收到时间跳转信号时，会播放从当前行切换到目标行的过渡动画（模拟用户拖动进度条）。若直接从分段起点开始截图，非首段的开头会出现明显的跳转伪影。Overlap 区间让这段过渡动画在正式截图前完全收敛。

### ProRes 串行编码

截图阶段并行，编码阶段串行。ProRes 4444 编码极为吃 CPU/内存（4K 60fps 单进程可达 40 GB+），多进程并发编码会导致系统卡死，因此编码始终只运行一个 ffmpeg 实例。

---

## TTML 文件格式

必须包含 Apple Music 风格的逐字时间轴（word-level timing）：

```xml
<p begin="00:11.437" end="00:14.420">
  <span begin="00:11.437" end="00:11.788">「</span>
  <span begin="00:11.788" end="00:11.943">ね</span>
  ...
  <span ttm:role="x-translation" xml:lang="zh-CN">翻译文本</span>
</p>
```

- 每个 `<p>` 是一行歌词，支持翻译子元素
- 每个 `<span>` 是一个字符或词，含 `begin`/`end` 毫秒级时间
- 翻译歌词用 `ttm:role="x-translation"` 标记

兼容 `@applemusic-like-lyrics/ttml` 的所有格式。

---

## 字体配置

项目内置两个自定义字体，通过 `@font-face` 加载：

| 字体族 | 文件 | 用途 |
|--------|------|------|
| `AMLL-Orig` | `assets/orig-font.otf` | 原歌词 |
| `AMLL-Trans` | `assets/trans-font.ttf` | 翻译歌词 |

如需替换字体，将字体文件放入 `assets/`，修改 `index.html` 中的 `@font-face` 声明即可。

---

## 输出格式

- **视频编码**：Apple ProRes 4444（`prores_ks -profile:v 4444`）
- **像素格式**：`yuva444p10le`（10-bit YUV + 完整 Alpha 通道）
- **容器**：QuickTime MOV
- **内容**：歌词字幕为纯白色，其余区域完全透明（Alpha = 0）

此格式可在 Final Cut Pro、DaVinci Resolve、Premiere Pro 等剪辑软件中直接作为字幕层叠加。

---

## 工作原理

1. **Express 服务器**提供静态资源和 TTML API（`GET /api/ttml?path=<path>`）
2. **render.js** 启动 Puppeteer 无头 Chrome，打开携带所有参数的页面 URL
3. 页面加载 AMLL 引擎，解析 TTML，初始化 `LyricPlayer`，触发 `window.__amllReady`
4. render.js 收到就绪信号后暂停页面的 auto-play 帧循环
5. **Warmup**：调用 `window.__amllWarmup(t)` 令弹簧瞬间跳到目标时刻的稳定状态，消除边界伪影
6. **逐帧循环**：
   - `window.__amllRenderFrame(t, msPerFrame)` — 精确推进到第 `t` 毫秒
   - `page.screenshot({ omitBackground: true })` — 截取透明 PNG
7. 所有帧完成后，ffmpeg 编码为 ProRes 4444 视频

### 透明通道

- 无头 Chrome 启动时加 `--default-background-color=0`（透明背景）
- `page.screenshot({ omitBackground: true })` 输出含 Alpha 的 PNG
- ffmpeg 用 `-pix_fmt yuva444p10le` 保留 Alpha 通道

---

## 项目结构

```
├── electron/
│   ├── main.js              # Electron 主进程
│   └── render-manager.js    # 渲染进程管理 & 进度聚合
├── src/
│   ├── components/
│   │   ├── RenderControls.tsx   # 渲染控制 & 进度 UI
│   │   └── OutputSettings.tsx   # 输出参数设置（含并行配置）
│   ├── hooks/
│   │   └── useRenderProgress.ts # IPC 进度订阅 Hook
│   ├── store/
│   │   └── renderParamsStore.ts # Zustand 全局状态
│   └── lib/
│       └── types.ts             # TypeScript 类型定义
├── render.js        # 渲染入口（orchestrator / worker / single 三模式）
├── render-core.js   # 共享渲染核心（Puppeteer 截图逻辑）
├── index.js         # Express 静态服务器（供 Puppeteer 访问 AMLL 页面）
└── index.html       # AMLL 歌词渲染页面
```

---

## 故障排查

| 现象 | 可能原因 | 解决 |
|------|----------|------|
| `ffmpeg` 找不到 | 未安装或不在 PATH | `winget install ffmpeg` / `brew install ffmpeg` |
| 视频背景不透明 | screenshot 缺少 `omitBackground` | 确认 `render-core.js` 中 `omitBackground: true` |
| 分段边界有跳转伪影 | overlap 时间不足 | 增大 `--overlap-ms`（默认 3000ms） |
| 并行渲染卡死 | 内存不足 | 减少 `--concurrency`，或降低分辨率/帧率 |
| 服务器启动超时 | 端口被占用 | 更换 `--server-port` |
| 逐字动画速度异常 | `__amllRenderFrame` 实现问题 | 检查 `index.html` 中的帧推进逻辑 |

---

## 许可证

本项目基于 [applemusic-like-lyrics](https://github.com/Steve-xmh/applemusic-like-lyrics) 构建。视频输出内容和歌词文件版权归原作者所有。
