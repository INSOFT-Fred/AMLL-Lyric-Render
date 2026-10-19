/**
 * AMLL Lyric Render — 共享渲染核心
 *
 * 所有渲染模式（单线程 / worker / orchestrator 内部）共用的底层能力：
 *   - 初始化 Puppeteer 页面会话
 *   - 等待 AMLL 就绪
 *   - warmup 到指定时刻（令弹簧/布局瞬间跳到稳定基线）
 *   - 逐帧推进并条件截图
 *   - 全片视频编码
 *
 * 不包含：
 *   - segment 规划（由 orchestrator 计算）
 *   - 多 worker 调度（由 orchestrator 管理）
 *   - 帧汇集（由 orchestrator 完成）
 */

"use strict";

const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { spawnSync, spawn } = require("child_process");
const { DOMParser } = require("@xmldom/xmldom");
const { TTMLParser, toAmllLyrics } = require("@applemusic-like-lyrics/ttml");
const encoderDefinitions = require("./render-encoders.json");

const END_PADDING_MS = 3000;

// ─────────────────────────────────────────
// 工具函数
// ─────────────────────────────────────────

function checkFfmpeg() {
  return spawnSync("ffmpeg", ["-version"], { stdio: "ignore", windowsHide: true }).status === 0;
}

function getRenderEncoderById(id) {
  return encoderDefinitions.find((encoder) => encoder.id === id) ?? encoderDefinitions[0];
}

/**
 * 图片序列编码（带结构化进度）。
 * 先写同目录的临时视频，编码成功后才替换目标，失败不损坏已有输出。
 */
async function encodeImageSequence({ fps, inputPattern, output, encoder, totalFrames, logEvent, reportProgress, signal, tempRoot }) {
  signal?.throwIfAborted();
  const extension = path.extname(output);
  const stagingDir = fs.mkdtempSync(path.join(tempRoot || path.dirname(path.resolve(output)), ".amll-encode-"));
  let publishPath;
  const stagedOutput = path.join(stagingDir, `output${extension || `.${encoder.extension}`}`);
  try {
    await new Promise((resolve, reject) => {
      const args = [
        "-framerate", String(fps),
        "-i", inputPattern,
        "-frames:v", String(totalFrames),
        "-c:v", encoder.ffmpegVideoCodec,
        ...encoder.ffmpegArgs,
        "-progress", "pipe:1",
        "-nostats",
        "-y", stagedOutput,
      ];

      const proc = spawn("ffmpeg", args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      const abort = () => proc.kill();
      signal?.addEventListener("abort", abort, { once: true });
      const startWall = Date.now();
      let lastFrame = 0;
      let lastFps = 0;
      let lastSpeed = "";
      let stdoutBuf = "";
      let stderrTail = [];

      proc.stdout.on("data", (data) => {
        stdoutBuf += data.toString();
        const lines = stdoutBuf.split("\n");
        stdoutBuf = lines.pop();
        for (const line of lines) {
          const m = line.trim().match(/^(\w+)=(.*)$/);
          if (!m) continue;
          const [, key, value] = m;
          if (key === "frame") {
            lastFrame = parseInt(value, 10) || lastFrame;
          } else if (key === "fps") {
            lastFps = parseFloat(value) || lastFps;
          } else if (key === "speed") {
            lastSpeed = value.trim();
          } else if (key === "progress") {
            // ffmpeg 每个进度周期以 progress=continue|end 结尾
            const percent = totalFrames > 0
              ? Math.min(100, parseFloat(((lastFrame / totalFrames) * 100).toFixed(1)))
              : 0;
            const elapsed = Math.round((Date.now() - startWall) / 1000);
            const eta = lastFrame > 0 && totalFrames > lastFrame
              ? Math.round((elapsed / lastFrame) * (totalFrames - lastFrame))
              : 0;
            if (logEvent) {
              logEvent(`[encode] ${lastFrame}/${totalFrames} (${percent}%) | fps ${lastFps.toFixed(0)} | speed ${lastSpeed || "?"} | elapsed ${elapsed}s | ETA ${eta}s`);
            }
            if (reportProgress) {
              reportProgress({
                type: "encoding-progress",
                currentFrames: lastFrame,
                totalFrames,
                percent,
                fps: lastFps,
                speed: lastSpeed,
                elapsed,
                eta,
              });
            }
          }
        }
      });

      proc.stderr.on("data", (data) => {
        // -nostats 已抑制周期性统计行；这里只保留报错定位用的尾部输出
        const lines = data.toString().split("\n").filter((l) => l.trim());
        stderrTail.push(...lines);
        if (stderrTail.length > 30) stderrTail = stderrTail.slice(-30);
      });

      proc.on("error", (err) => reject(err));
      proc.on("close", (code) => {
        signal?.removeEventListener("abort", abort);
        if (signal?.aborted) {
          reject(signal.reason);
        } else if (code === 0) {
          resolve();
        } else {
          for (const line of stderrTail) {
            if (logEvent) logEvent(`[ffmpeg] ${line}`);
          }
          reject(new Error(`ffmpeg 以退出码 ${code} 终止`));
        }
      });
    });
    signal?.throwIfAborted();
    try { fs.renameSync(stagedOutput, path.resolve(output)); }
    catch (err) {
      if (err.code !== "EXDEV") throw err;
      // CLI 可指定另一个磁盘上的临时根；先复制到输出旁再替换，保留旧成品。
      publishPath = path.join(path.dirname(path.resolve(output)), `.amll-publish-${path.basename(stagingDir)}${extension}`);
      fs.copyFileSync(stagedOutput, publishPath, fs.constants.COPYFILE_EXCL);
      signal?.throwIfAborted();
      fs.renameSync(publishPath, path.resolve(output));
    }
  } finally {
    if (publishPath) fs.rmSync(publishPath, { force: true });
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}

function isServerReachable(urlString) {
  return new Promise((resolve) => {
    let url;
    try { url = new URL("/api/health", urlString); } catch { resolve(false); return; }
    const client = url.protocol === "https:" ? https : http;
    const req = client.get(url, { timeout: 3000 }, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
        if (body.length > 4096) req.destroy();
      });
      res.on("error", () => resolve(false));
      res.on("end", () => {
        try { resolve(res.statusCode === 200 && JSON.parse(body).service === "amll-lyric-render"); }
        catch { resolve(false); }
      });
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

async function stopRenderServer(proc) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  await new Promise((resolve) => {
    let timeout;
    const done = () => { clearTimeout(timeout); resolve(); };
    proc.once("close", done);
    proc.once("error", done);
    proc.kill();
    timeout = setTimeout(() => { proc.kill("SIGKILL"); }, 2000);
  });
}

async function ensureRenderServer(config) {
  config.signal?.throwIfAborted();
  if (await isServerReachable(config.serverUrl)) return null;
  config.signal?.throwIfAborted();
  const proc = spawn(process.execPath, [path.join(__dirname, "index.js"),
    `--port=${config.serverPort}`, `--ttml=${config.ttmlPath}`], {
    cwd: __dirname, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  let timeout;
  let abort;
  try {
    await new Promise((resolve, reject) => {
      let output = "";
      const onData = (data) => {
        output = (output + data).slice(-8192);
        if (output.includes("本地服务器已启动")) resolve();
      };
      proc.stdout.on("data", onData);
      proc.stderr.on("data", onData);
      proc.once("error", reject);
      proc.once("close", (code) => reject(new Error(`服务器退出 ${code}: ${output.trim()}`)));
      abort = () => reject(config.signal.reason);
      config.signal?.addEventListener("abort", abort, { once: true });
      timeout = setTimeout(() => reject(new Error("服务器启动超时")), 10000);
    });
    config.signal?.throwIfAborted();
    if (!await isServerReachable(config.serverUrl)) throw new Error(`服务器健康检查失败: ${config.serverUrl}`);
    return proc;
  } catch (err) {
    await stopRenderServer(proc);
    throw err;
  } finally {
    clearTimeout(timeout);
    config.signal?.removeEventListener("abort", abort);
  }
}

// 与页面使用同一个 TTML 解析器，避免用最后一个 span 的 end 截短重叠歌词。
function getTtmlTiming(raw) {
  const domParser = new DOMParser({
    onError(level, message) {
      if (level !== "warning") throw new Error(`TTML XML 解析失败: ${message}`);
    },
  });
  const parsed = toAmllLyrics(TTMLParser.parse(raw, { domParser }));
  if (!parsed.lines.length) throw new Error("TTML 解析结果没有歌词行");
  let lyricStartTime = Infinity;
  let lastEndMs = -Infinity;
  for (const line of parsed.lines) {
    if (!Number.isFinite(line.startTime) || !Number.isFinite(line.endTime) || line.endTime < line.startTime) {
      throw new Error("TTML 歌词时间无效");
    }
    lyricStartTime = Math.min(lyricStartTime, line.startTime);
    lastEndMs = Math.max(lastEndMs, line.endTime);
  }
  if (lyricStartTime < 0 || lastEndMs <= 0) throw new Error("TTML 歌词时间无效");
  return { lyricStartTime, lastEndMs };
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
  if (config.origLineHeight)    params.set("origLineHeight", config.origLineHeight);
  if (config.transLineHeight)   params.set("transLineHeight", config.transLineHeight);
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
  if (Number.isFinite(config.unsungOpacity)) {
    params.set("unsungOpacity", String(config.unsungOpacity));
  }
  if (Number.isFinite(config.transOpacity)) {
    params.set("transOpacity", String(config.transOpacity));
  }
  if (Number.isFinite(config.offsetX) && config.offsetX !== 0) {
    params.set("offsetX", String(config.offsetX));
  }
  if (Number.isFinite(config.offsetY) && config.offsetY !== 0) {
    params.set("offsetY", String(config.offsetY));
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
 *     globalStartMs,              - 全片逻辑起点（与 TTML 绝对时间轴一致）
 *     msPerFrame,                 - 每帧毫秒数
 *     tempDir,                    - 本段帧输出目录
 *     logEvent,                   - (msg: string) => void   输出结构化日志
 *     reportProgress,            - (p: object) => void     推送 render:progress
 *     signal                      - AbortSignal（放在 config 中）
 *   }
 */
async function renderSegment(config, segment) {
  const {
    width, height, logEvent, reportProgress, abortFlag, signal,
  } = config;
  const {
    segmentIndex, outputStartFrame, outputEndFrameExclusive,
    outputStartMs, renderStartMs, warmupStartMs, globalStartMs,
    msPerFrame, tempDir,
  } = segment;

  const frameCount = outputEndFrameExclusive - outputStartFrame;
  const pageUrl = buildPageUrl(config);

  reportProgress({
    type: "worker-started",
    workerId: String(segmentIndex),
    segmentIndex,
    warmupStartMs,
    renderStartMs,
    outputStartMs,
    outputStartFrame,
    frameCount,
  });

  let browser = null;
  let serverProc = null;
  const checkAbort = () => {
    signal?.throwIfAborted();
    if (abortFlag?.value) throw new Error("渲染已取消");
  };
  const abort = () => {
    if (browser) browser.close().catch(() => {});
    serverProc?.kill();
  };
  signal?.addEventListener("abort", abort, { once: true });

  try {
    checkAbort();
    serverProc = await ensureRenderServer(config);
    checkAbort();

    // ── 浏览器 ──
    logEvent(`[render] 段${segmentIndex} 启动浏览器...`);
    const { default: puppeteer } = await import("puppeteer");
    browser = await puppeteer.launch({
      headless: true,
      args: ["--no-sandbox", "--disable-setuid-sandbox", "--default-background-color=0"],
    });

    checkAbort();
    const page = await browser.newPage();
    await page.setViewport({ width, height });
    let pageError = null;
    page.on("pageerror", (err) => { pageError = err; logEvent(`[PAGE] ${err.message}`); });

    await page.goto(pageUrl, { waitUntil: "networkidle0", timeout: 60000 });
    await page.waitForFunction(() => window.__amllReady === true || Boolean(window.__amllError), { timeout: 30000 });
    const initializationError = await page.evaluate(() => window.__amllError || null);
    if (initializationError || pageError) throw new Error(initializationError || pageError.message);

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
      checkAbort();
      if (pageError) throw pageError;

      // 计算全局帧 index
      const globalFrame = renderStartFrame + localFrame;
      const targetTime = globalStartMs + globalFrame * msPerFrame;

      // ── 推进渲染 ──
      const t0 = Date.now();
      await page.evaluate((t, d) => {
        if (window.__amllError) throw new Error(window.__amllError);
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
            workerId: String(segmentIndex),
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

    checkAbort();
    if (pageError) throw pageError;
    if (framesRendered !== frameCount) throw new Error(`段 ${segmentIndex} 帧数不完整: ${framesRendered}/${frameCount}`);
    // worker 只负责截图 PNG，不做 ProRes 编码
    // 编码由 orchestrator 在所有 worker 完成后串行执行，避免多进程并发编码卡死
    reportProgress({
      type: "worker-complete",
      workerId: String(segmentIndex),
      segmentIndex,
      tempDir,
      frameCount: framesRendered,
    });
  } finally {
    signal?.removeEventListener("abort", abort);
    if (browser) {
      try { await browser.close(); } catch (_) {}
    }
    await stopRenderServer(serverProc);
  }
}

// ─────────────────────────────────────────
// 公共导出（单线程全片渲染也走这里）
// ─────────────────────────────────────────

/**
 * 全片渲染（单线程入口）。
 * 与 worker 走完全相同的帧推进路径（renderSegment），保证单线程/并行输出一致。
 */
async function renderFullMovie(config) {
  const { fps, output, ttmlPath, logEvent, reportProgress } = config;
  if (!checkFfmpeg()) throw new Error("未找到 ffmpeg，请先安装并加入 PATH");
  const msPerFrame = 1000 / fps;
  const encoder = getRenderEncoderById(config.encoder);
  const { lyricStartTime, lastEndMs } = getTtmlTiming(fs.readFileSync(path.resolve(__dirname, ttmlPath), "utf-8"));
  const totalFrames = Math.ceil((lastEndMs + END_PADDING_MS) / msPerFrame);
  if (config.tempRoot) fs.mkdirSync(config.tempRoot, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(config.tempRoot || path.dirname(path.resolve(output)), "amll-render-job-"));
  const tempDir = path.join(tempRoot, "frames");
  try {
    fs.mkdirSync(tempDir, { recursive: true });
    await renderSegment({
      ...config,
      reportProgress: (payload) => {
        if (payload?.type === "worker-progress") {
          reportProgress({
            type: "overall-progress", currentFrames: payload.localFrames, totalFrames: payload.localTotal,
            percent: payload.percent, elapsed: payload.elapsed, eta: payload.eta,
          });
        } else reportProgress(payload);
      },
    }, {
      segmentIndex: 0, outputStartFrame: 0, outputEndFrameExclusive: totalFrames,
      outputStartMs: 0, renderStartMs: 0,
      warmupStartMs: Math.min(lyricStartTime - 10000, -10000),
      globalStartMs: 0, msPerFrame, tempDir,
    });

    logEvent(`[render] ffmpeg encode (${encoder.label} + Alpha)...`);
    reportProgress({ type: "phase", phase: "encoding" });
    await encodeImageSequence({
      fps, inputPattern: path.join(tempDir, "frame_%06d.png"), output, encoder, totalFrames,
      logEvent, reportProgress, signal: config.signal, tempRoot,
    });
    reportProgress({ type: "phase", phase: "done" });
    logEvent(`[render] Completed: ${output}`);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

module.exports = {
  renderSegment,
  renderFullMovie,
  buildPageUrl,
  isServerReachable,
  ensureRenderServer,
  stopRenderServer,
  getTtmlTiming,
  checkFfmpeg,
  getRenderEncoderById,
  encodeImageSequence,
  END_PADDING_MS,
};
