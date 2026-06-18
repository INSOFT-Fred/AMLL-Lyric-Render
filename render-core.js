/**
 * AMLL Lyric Render — 共享渲染核心
 *
 * 所有渲染模式（单线程 / worker / orchestrator 内部）共用的底层能力：
 *   - 初始化 Puppeteer 页面会话
 *   - 等待 AMLL 就绪
 *   - warmup 到指定时刻（令弹簧/布局瞬间跳到稳定基线）
 *   - 逐帧推进并条件截图
 *   - 单段视频编码
 *
 * 不包含：
 *   - segment 规划（由 orchestrator 计算）
 *   - 多 worker 调度（由 orchestrator 管理）
 *   - 最终拼接（由 orchestrator 调用 ffmpeg concat）
 */

"use strict";

const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { execSync, spawn } = require("child_process");
const encoderDefinitions = require("./render-encoders.json");

const END_PADDING_MS = 3000;

// ─────────────────────────────────────────
// 工具函数
// ─────────────────────────────────────────

function ts() {
  return new Date().toISOString().slice(11, 19);
}

function checkFfmpeg() {
  try {
    execSync("ffmpeg -version", { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function getRenderEncoderById(id) {
  return encoderDefinitions.find((encoder) => encoder.id === id) ?? encoderDefinitions[0];
}

function quoteArg(value) {
  return `"${String(value).replace(/"/g, '\\"')}"`;
}

function buildImageSequenceEncodeCommand({ fps, inputPattern, output, encoder }) {
  const ffmpegArgs = [
    "ffmpeg",
    "-framerate", String(fps),
    "-i", quoteArg(inputPattern),
    "-c:v", encoder.ffmpegVideoCodec,
    ...encoder.ffmpegArgs,
    "-y", quoteArg(output),
  ];
  return ffmpegArgs.join(" ");
}

function isServerReachable(urlString) {
  return new Promise((resolve) => {
    const url = new URL(urlString);
    const client = url.protocol === "https:" ? https : http;
    const req = client.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: "/",
        method: "GET",
        timeout: 3000,
      },
      (res) => {
        res.resume();
        resolve(true);
      }
    );
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
    req.end();
  });
}

function parseTtmlClockMs(value) {
  const parts = String(value || "").trim().match(/^(\d+):(\d{2})(?::(\d{2}))?\.(\d+)$/);
  if (!parts) return null;
  const hasHours = parts[3] !== undefined;
  const hours = hasHours ? parseInt(parts[1], 10) : 0;
  const minutes = hasHours ? parseInt(parts[2], 10) : parseInt(parts[1], 10);
  const seconds = hasHours ? parseInt(parts[3], 10) : parseInt(parts[2], 10);
  const milliseconds = parseInt(parts[4].padEnd(3, "0").slice(0, 3), 10);
  return hours * 3600000 + minutes * 60000 + seconds * 1000 + milliseconds;
}

function parseTtmlTimestampMs(raw, tagName, attrName) {
  const pattern = new RegExp(`<${tagName}\\b[^>]*${attrName}="([^"]+)"`, "i");
  const match = raw.match(pattern);
  return match ? parseTtmlClockMs(match[1]) : null;
}

function parseLastTtmlTimestampMs(raw, attrName) {
  const matches = [...raw.matchAll(new RegExp(`${attrName}="([^"]+)"`, "g"))];
  for (let i = matches.length - 1; i >= 0; i--) {
    const parsed = parseTtmlClockMs(matches[i][1]);
    if (parsed !== null) return parsed;
  }
  return null;
}

// ─────────────────────────────────────────
// 页面 URL 构造
// ─────────────────────────────────────────

/**
 * 构造 AMLL 渲染页面的完整 URL。
 * 页面 (index.html) 会解析这些参数来配置 LyricPlayer 的样式与数据源。
 */
function buildPageUrl(config) {
  const params = new URLSearchParams();
  const tailHoldMs = Number.isFinite(config.tailHoldMs) ? config.tailHoldMs : END_PADDING_MS;
  params.set("visibleLines", String(config.visibleLines));
  params.set("ttmlPath", config.ttmlPath);
  params.set("tailHoldMs", String(tailHoldMs));
  if (typeof config.alignPosition === "number" && Number.isFinite(config.alignPosition)) {
    params.set("alignPosition", String(config.alignPosition));
  }
  if (config.origFontFamily)    params.set("origFontFamily", config.origFontFamily);
  if (config.transFontFamily)   params.set("transFontFamily", config.transFontFamily);
  if (config.origFontSize)      params.set("origFontSize", config.origFontSize);
  if (config.transFontSize)     params.set("transFontSize", config.transFontSize);
  if (config.origFontWeight)    params.set("origFontWeight", config.origFontWeight);
  if (config.transFontWeight)   params.set("transFontWeight", config.transFontWeight);
  if (config.stroke && config.stroke.enabled) {
    params.set("strokeEnabled", "1");
    params.set("strokeColor", config.stroke.color);
    params.set("strokeWidth", String(config.stroke.width));
  }
  if (config.shadow && config.shadow.enabled) {
    params.set("shadowEnabled", "1");
    params.set("shadowOffsetX", String(config.shadow.offsetX));
    params.set("shadowOffsetY", String(config.shadow.offsetY));
    params.set("shadowBlur", String(config.shadow.blur));
    params.set("shadowOpacity", String(config.shadow.opacity));
  }
  return `${config.serverUrl}/?${params.toString()}`;
}

// ─────────────────────────────────────────
// 渲染核心
// ─────────────────────────────────────────

/**
 * 单段渲染器。
 *
 * @param {object} config          - 渲染全局配置（分辨率、路径等）
 * @param {object} segment         - 本段的规范：
 *   {
 *     segmentIndex,               // 段编号
 *     outputStartFrame,           - 本段正式输出的起始帧（含）
 *     outputEndFrameExclusive,    - 本段正式输出的结束帧（不含）
 *     outputStartMs,              - 本段正式输出的起始时间（ms）
 *     renderStartMs,              - 本段内部推进的起始时间（ms，可能早于 outputStartMs）
 *     lyricStartTime,             - 歌词第一行开始时间（ms）
 *     globalStartMs,              - 全片逻辑起点（与 TTML 绝对时间轴一致）
 *     msPerFrame,                 - 每帧毫秒数
 *     prerollMs,                  - 预卷毫秒数
 *     totalGlobalFrames,          - 全片总帧数（用于进度百分比）
 *     tempDir,                    - 本段帧输出目录
 *     videoPath,                  - 本段编码后 .mov 路径
 *     logEvent,                   - (msg: string) => void   输出结构化日志
 *     reportProgress,            - (p: object) => void     推送 render:progress
 *     abortFlag                   - { value: boolean }      orchestrator 设置它来中止
 *   }
 */
async function renderSegment(config, segment) {
  const {
    width, height, fps, serverUrl, logEvent, reportProgress, abortFlag,
  } = config;
  const {
    segmentIndex, outputStartFrame, outputEndFrameExclusive,
    outputStartMs, renderStartMs, warmupStartMs, lyricStartTime, globalStartMs,
    msPerFrame, prerollMs, totalGlobalFrames, tempDir, videoPath,
  } = segment;

  const frameCount = outputEndFrameExclusive - outputStartFrame;
  const pageUrl = buildPageUrl(config);

  logEvent(`[render-event] ${JSON.stringify({
    type: "worker-started",
    workerId: process.env.__WORKER_ID__,
    segmentIndex,
    warmupStartMs,
    renderStartMs,
    outputStartMs,
    outputStartFrame,
    frameCount,
  })}`);

  let browser = null;
  let serverProc = null;
  let ownsServer = false;

  try {
    // ── 服务 ──
    if (await isServerReachable(serverUrl)) {
      logEvent(`[render] 段${segmentIndex} 复用现有服务器 ${serverUrl}`);
    } else {
      logEvent(`[render] 段${segmentIndex} 启动本地服务器 ${serverUrl}...`);
      serverProc = spawn(process.execPath, [path.join(__dirname, "index.js"), `--port=${config.serverPort}`, `--ttml=${config.ttmlPath}`], {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "pipe"],
      });
      await new Promise((resolve, reject) => {
        let ready = false;
        const onData = (data) => {
          if (!ready && data.toString().includes("本地服务器已启动")) {
            ready = true;
            resolve();
          }
        };
        serverProc.stdout.on("data", onData);
        serverProc.stderr.on("data", onData);
        serverProc.on("error", reject);
        serverProc.on("exit", (code) => {
          if (!ready) reject(new Error(`服务器退出 ${code}`));
        });
        setTimeout(() => reject(new Error("服务器启动超时")), 10000);
      });
      ownsServer = true;
    }

    // ── 浏览器 ──
    logEvent(`[render] 段${segmentIndex} 启动浏览器...`);
    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--default-background-color=0"],
    });

    const page = await browser.newPage();
    await page.setViewport({ width, height });
    page.on("pageerror", (err) => logEvent(`[PAGE] ${err.message}`));

    await page.goto(pageUrl, { waitUntil: "networkidle0", timeout: 60000 });
    await page.waitForFunction(() => window.__amllReady === true, { timeout: 30000 });

    const lyricStart = await page.evaluate(() => window.__amllStartTime);
    logEvent(`[render] 段${segmentIndex} AMLL 就绪，歌词起始 ${lyricStart}ms`);

    // ── 暂停 auto-play ──
    await page.evaluate(() => window.__amllPauseAutoPlay());

    // ── Warmup：从与单线程一致的早期基线进入，再顺序推进到分段起点 ──
    logEvent(`[render] 段${segmentIndex} 预热至 ${warmupStartMs}ms，并顺序推进到分段起点...`);
    await page.evaluate(async (t, d) => { await window.__amllWarmup(t, d); }, warmupStartMs, msPerFrame);

    // ── 逐帧推进（overlap 区间只推进不截图） ──
    logEvent(`[render] 段${segmentIndex} 开始推进 ${frameCount} 帧 [${outputStartFrame}, ${outputEndFrameExclusive})...`);

    const renderStartFrame = Math.max(
      0,
      Math.round((renderStartMs - globalStartMs) / msPerFrame)
    );
    const totalLocalFrames = outputEndFrameExclusive - renderStartFrame;
    const startWall = Date.now();
    let totalRenderMs = 0, totalShotMs = 0, framesRendered = 0;

    for (let localFrame = 0; localFrame < totalLocalFrames; localFrame++) {
      if (abortFlag && abortFlag.value) {
        logEvent(`[render] 段${segmentIndex} 收到中止信号`);
        break;
      }

      // 计算全局帧 index
      const globalFrame = renderStartFrame + localFrame;
      const targetTime = globalStartMs + globalFrame * msPerFrame;

      // ── 推进渲染 ──
      const t0 = Date.now();
      await page.evaluate((t, d) => {
        window.__amllRenderFrame(t, d);
        return new Promise((r) => requestAnimationFrame(r));
      }, targetTime, msPerFrame);
      totalRenderMs += Date.now() - t0;

      // ── 条件截图：只在本段输出区间内落盘 ──
      if (globalFrame >= outputStartFrame && globalFrame < outputEndFrameExclusive) {
        const t1 = Date.now();
        const localFrameName = String(framesRendered).padStart(6, "0");
        const framePath = `${tempDir}/frame_${localFrameName}.png`;
        await page.screenshot({ path: framePath, omitBackground: true, type: "png" });
        totalShotMs += Date.now() - t1;
        framesRendered++;

        // ── 进度上报（每 50 帧或最后一帧） ──
        if (framesRendered % 50 === 0 || framesRendered === frameCount) {
          const elapsed = (Date.now() - startWall) / 1000;
          const avgR = (totalRenderMs / framesRendered).toFixed(0);
          const avgS = (totalShotMs / framesRendered).toFixed(0);
          const eta = framesRendered > 0 ? (elapsed / framesRendered) * (frameCount - framesRendered) : 0;
          // percent 为本段内进度，供前端每个 worker 独立显示
          const localPct = parseFloat(((framesRendered / frameCount) * 100).toFixed(1));
          logEvent(
            `[render] 段${segmentIndex} ${framesRendered}/${frameCount} (${localPct}%) | ` +
            `render ${avgR}ms | shot ${avgS}ms | elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
          );
          reportProgress({
            type: "worker-progress",
            workerId: process.env.__WORKER_ID__,
            segmentIndex,
            localFrames: framesRendered,
            localTotal: frameCount,
            percent: localPct,
            elapsed: parseInt(elapsed, 10),
            eta: parseInt(eta, 10),
          });
        }
      } else if (globalFrame < outputStartFrame) {
        // Chromium 的截图会强制完成一次布局/绘制。overlap 区间如果只推进
        // requestAnimationFrame 而不截图，AMLL 的 DOM/WebAnimation 状态在
        // worker 首帧附近会与完整单段渲染有轻微漂移，间奏中尤其明显。
        // 这里丢弃截图结果，只保留相同的绘制路径，避免片段交界跳变。
        await page.screenshot({ omitBackground: true, type: "png" });
      }
    }

    // worker 只负责截图 PNG，不做 ProRes 编码
    // 编码由 orchestrator 在所有 worker 完成后串行执行，避免多进程并发编码卡死
    logEvent(`[render-event] ${JSON.stringify({
      type: "worker-complete",
      workerId: process.env.__WORKER_ID__,
      segmentIndex,
      tempDir,
      videoPath,
      frameCount: framesRendered,
    })}`);
  } finally {
    if (browser) {
      try { await browser.close(); } catch (_) {}
    }
    if (ownsServer && serverProc && !serverProc.killed) {
      try { serverProc.kill(); } catch (_) {}
    }
  }
}

// ─────────────────────────────────────────
// 公共导出（单线程全片渲染也走这里）
// ─────────────────────────────────────────

/**
 * 全片渲染（单线程 backward-compatible 入口）。
 * 等价于 orchestrator 只分配一段、concurrency=1 的情况。
 */
async function renderFullMovie(config) {
  const {
    width, height, fps, output, ttmlPath, visibleLines,
    alignPosition, origFontFamily, transFontFamily,
    origFontSize, transFontSize, origFontWeight, transFontWeight,
    stroke, shadow, serverPort, serverUrl, logEvent, reportProgress,
  } = config;

  const MS_PER_FRAME = 1000 / fps;
  const PREROLL_MS = 0;

  const raw = fs.readFileSync(path.resolve(__dirname, ttmlPath), "utf-8");
  const matches = [...raw.matchAll(/end="(\d+):(\d+)\.(\d+)"/g)];
  if (!matches.length) throw new Error("TTML 解析失败：未找到结束时间");
  const last = matches[matches.length - 1];
  const mm = parseInt(last[1], 10), ss = parseInt(last[2], 10);
  const mmm = parseInt(last[3].padEnd(3, "0"), 10);
  const durationMs = mm * 60000 + ss * 1000 + mmm;
  const preRollFrames = Math.round(PREROLL_MS / MS_PER_FRAME);
  const totalFrames = Math.ceil(durationMs / MS_PER_FRAME) + preRollFrames;
  const lyricStartTime = 0; // AMLL 内部会覆盖
  const globalStartMs = 0;

  const tempDir = path.join(__dirname, "frames_cache");
  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true });
  fs.mkdirSync(tempDir, { recursive: true });
  let serverProc = null;
  let ownsServer = false;

  // 启动浏览器
  if (!await isServerReachable(serverUrl)) {
    logEvent(`[render] 启动本地服务器...`);
    serverProc = spawn(process.execPath, [path.join(__dirname, "index.js"), `--port=${serverPort}`, `--ttml=${ttmlPath}`], {
      cwd: __dirname, stdio: ["ignore", "pipe", "pipe"],
    });
    ownsServer = true;
    await new Promise((resolve, reject) => {
      let ready = false;
      const onData = (data) => {
        if (!ready && data.toString().includes("本地服务器已启动")) { ready = true; resolve(); }
      };
      serverProc.stdout.on("data", onData);
      serverProc.stderr.on("data", onData);
      serverProc.on("error", reject);
      serverProc.on("exit", (code) => { if (!ready) reject(new Error("服务器退出 " + code)); });
      setTimeout(() => reject(new Error("服务器启动超时")), 10000);
    });
  }

  const browser = await puppeteer.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--default-background-color=0"],
  });

  const page = await browser.newPage();
  await page.setViewport({ width, height });
  page.on("pageerror", (err) => logEvent(`[PAGE] ${err.message}`));

  const pageUrl = buildPageUrl(config);
  logEvent(`[render] 打开页面 ${pageUrl}...`);
  await page.goto(pageUrl, { waitUntil: "networkidle0", timeout: 60000 });
  await page.waitForFunction(() => window.__amllReady === true, { timeout: 30000 });

  const lyricStart = await page.evaluate(() => window.__amllStartTime);
  logEvent(`[render] AMLL 就绪。歌词起始 ${lyricStart}ms`);

  await page.evaluate(() => window.__amllPauseAutoPlay());
  // warmup 到歌词开始前足够早的时间，确保弹簧稳定在"无焦点行"状态，
  // 使第一行能以完整的入场动画从屏幕外滑入焦点行
  await page.evaluate(async (t, d) => { await window.__amllWarmup(t, d); }, lyricStart - 10000, MS_PER_FRAME);

  const startWall = Date.now();
  let totalRenderMs = 0, totalShotMs = 0;

  for (let i = 0; i < totalFrames; i++) {
    const done = i + 1;
    const framePath = `${tempDir}/frame_${String(i).padStart(6, "0")}.png`;
    const targetTime = globalStartMs + i * MS_PER_FRAME;

    const t0 = Date.now();
    await page.evaluate((t, d) => {
      window.__amllRenderFrame(t, d);
      return new Promise((r) => requestAnimationFrame(r));
    }, targetTime, MS_PER_FRAME);
    totalRenderMs += Date.now() - t0;

    const t1 = Date.now();
    await page.screenshot({ path: framePath, omitBackground: true, type: "png" });
    totalShotMs += Date.now() - t1;

    if (done % 50 === 0 || done === totalFrames) {
      const elapsed = (Date.now() - startWall) / 1000;
      const pct = ((done / totalFrames) * 100).toFixed(1);
      const avgR = (totalRenderMs / done).toFixed(0);
      const avgS = (totalShotMs / done).toFixed(0);
      const eta = done > 0 ? (elapsed / done) * (totalFrames - done) : 0;
      logEvent(
        `[render] ${done}/${totalFrames} (${pct}%) | render ${avgR}ms | shot ${avgS}ms | ` +
        `elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
      );
      reportProgress({
        type: "overall-progress",
        currentFrames: done,
        totalFrames,
        percent: parseFloat(pct),
        elapsed: parseInt(elapsed, 10),
        eta: parseInt(eta, 10),
      });
    }
  }

  await browser.close();

  if (!checkFfmpeg()) {
    logEvent(`[render] 未检测到 ffmpeg！PNG 帧保留在 ${tempDir}`);
    process.exit(1);
  }

  logEvent(`[render] ffmpeg 合并 (ProRes 4444 + Alpha)...`);
  execSync(
    `ffmpeg -framerate ${fps} -i "${tempDir}/frame_%06d.png" ` +
    `-c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -y "${output}"`,
    { stdio: "inherit" }
  );

  try { fs.rmSync(tempDir, { recursive: true }); } catch (_) {}
  logEvent(`[render] 完成！→ ${output}`);
}

// Keep single-thread rendering on the exact same frame stepping path as workers.
// This makes frame-by-frame comparisons meaningful and removes single/parallel drift.
async function renderFullMovie(config) {
  const { fps, output, ttmlPath, logEvent, reportProgress } = config;
  const msPerFrame = 1000 / fps;
  const prerollMs = 0;
  const encoder = getRenderEncoderById(config.encoder);

  const raw = fs.readFileSync(path.resolve(__dirname, ttmlPath), "utf-8");
  const lastEndMs = parseLastTtmlTimestampMs(raw, "end");
  if (lastEndMs === null) throw new Error("TTML parse failed: missing end timestamp");

  const lyricStartTime = parseTtmlTimestampMs(raw, "p", "begin") ?? 0;
  const globalStartMs = 0;
  const totalFrames = Math.ceil(((lastEndMs + END_PADDING_MS) - globalStartMs) / msPerFrame);
  const tempDir = path.join(__dirname, "frames_cache");

  if (fs.existsSync(tempDir)) fs.rmSync(tempDir, { recursive: true, force: true });
  fs.mkdirSync(tempDir, { recursive: true });

  await renderSegment(
    {
      ...config,
      reportProgress: (payload) => {
        if (payload && payload.type === "worker-progress") {
          reportProgress({
            type: "overall-progress",
            currentFrames: payload.localFrames,
            totalFrames: payload.localTotal,
            percent: payload.percent,
            elapsed: payload.elapsed,
            eta: payload.eta,
          });
          return;
        }
        reportProgress(payload);
      },
    },
    {
      segmentIndex: 0,
      outputStartFrame: 0,
      outputEndFrameExclusive: totalFrames,
      outputStartMs: globalStartMs,
      renderStartMs: globalStartMs,
      warmupStartMs: Math.min(lyricStartTime - 10000, -10000),
      lyricStartTime,
      globalStartMs,
      msPerFrame,
      prerollMs,
      totalGlobalFrames: totalFrames,
      tempDir,
      videoPath: output,
    }
  );

  if (!checkFfmpeg()) {
    logEvent(`[render] ffmpeg not found; PNG frames kept at ${tempDir}`);
    process.exit(1);
  }

  logEvent(`[render] ffmpeg encode (${encoder.label} + Alpha)...`);
  execSync(
    buildImageSequenceEncodeCommand({
      fps,
      inputPattern: `${tempDir}/frame_%06d.png`,
      output,
      encoder,
    }),
    { stdio: "inherit" }
  );

  try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (_) {}
  logEvent(`[render] Completed: ${output}`);
}

module.exports = {
  renderSegment,
  renderFullMovie,
  buildPageUrl,
  isServerReachable,
  checkFfmpeg,
  getRenderEncoderById,
  buildImageSequenceEncodeCommand,
  END_PADDING_MS,
};
