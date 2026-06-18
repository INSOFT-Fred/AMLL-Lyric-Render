/**
 * AMLL Lyric Render — Orchestrator / Worker 入口
 *
 * 角色由 --mode=orchestrator|worker|single 决定（默认 single 保持向后兼容）。
 *
 * Orchestrator：
 *   - 解析 TTML 时长，计算 segment 切分
 *   - 启动多个 worker 子进程
 *   - 监听 stdout/stderr 事件
 *   - 聚合进度并上报
 *   - 所有段完成后调用 ffmpeg concat 拼接最终视频
 *
 * Worker：
 *   - 导入 render-core.js 的 renderSegment()
 *   - 只渲染自己被分配的那一段
 *
 * Single（默认向后兼容）：
 *   - 走原来单线程全片渲染路径
 */

"use strict";

const fs = require("fs");
const path = require("path");
const { spawn, execSync } = require("child_process");
const os = require("os");
const { getRenderEncoderById, buildImageSequenceEncodeCommand, END_PADDING_MS } = require("./render-core.js");

// ─────────────────────────────────────────
// CLI 参数解析
// ─────────────────────────────────────────

const args = {};
process.argv.slice(2).forEach((a) => {
  const m = a.match(/^--(\w[\w-]*)=(.+)$/);
  if (m) args[m[1]] = m[2];
});

const MODE           = args.mode || "single";
const CONCURRENCY    = parseInt(args.concurrency, 10) || os.cpus().length;
const OVERLAP_MS     = parseInt(args["overlap-ms"]) || 5000;

// 标准渲染参数（兼容原有）
const WIDTH          = parseInt(args.width, 10) || 1920;
const HEIGHT         = parseInt(args.height, 10) || 1080;
const FPS            = parseInt(args.fps, 10) || 30;
const OUTPUT         = args.output || "output.mov";
const ENCODER_ID     = args.encoder || "prores_4444";
const TTML_PATH      = args.ttml || "./assets/test.ttml";
const VISIBLE_LINES  = parseInt(args["visible-lines"], 10) || 3;
const ALIGN_POSITION = args["align-position"] !== undefined ? parseFloat(args["align-position"]) : 0.5;
const ORIG_FONT_FAMILY = args["orig-font-family"] || "";
const TRANS_FONT_FAMILY = args["trans-font-family"] || "";
const ORIG_FONT_SIZE = args["orig-font-size"] || "";
const TRANS_FONT_SIZE = args["trans-font-size"] || "";
const ORIG_FONT_WEIGHT = args["orig-font-weight"] || "";
const TRANS_FONT_WEIGHT = args["trans-font-weight"] || "";
const STROKE_ENABLED = args["stroke-enabled"] === "1";
const STROKE_COLOR   = args["stroke-color"] || "#000000";
const STROKE_WIDTH   = parseFloat(args["stroke-width"]) || 3;
const SHADOW_ENABLED = args["shadow-enabled"] === "1";
const SHADOW_OFFSET_X = parseFloat(args["shadow-offset-x"]) || 1;
const SHADOW_OFFSET_Y = parseFloat(args["shadow-offset-y"]) || 2;
const SHADOW_BLUR    = parseFloat(args["shadow-blur"]) || 2;
const SHADOW_OPACITY = parseFloat(args["shadow-opacity"]) || 0.7;
const SERVER_PORT    = parseInt(args["server-port"], 10) || 3000;
const SERVER_HOST    = args["server-host"] || "http://localhost";
const SERVER_URL     = `${SERVER_HOST}:${SERVER_PORT}`;
const ENCODER        = getRenderEncoderById(ENCODER_ID);

const MS_PER_FRAME   = 1000 / FPS;
const PREROLL_MS     = 0;
const JOB_TEMP_DIR   = path.resolve(__dirname, "temp", `render-job-${Date.now()}`).replace(/\\/g, "/");

// Worker 模式下需要的额外参数
const WORKER_ID       = args["worker-id"] || "0";
const SEGMENT_INDEX   = parseInt(args["segment-index"], 10) || 0;
const SEGMENT_TOTAL   = parseInt(args["segment-total"], 10) || 1;
const SEGMENT_OUTPUT_START = parseInt(args["segment-output-start"], 10) || 0;
const SEGMENT_OUTPUT_END   = parseInt(args["segment-output-end"], 10) || 0;
const SEGMENT_RENDER_START = parseInt(args["segment-render-start"], 10) || 0;
const SEGMENT_WARMUP_START = parseInt(args["segment-warmup-start"], 10) || 0;
const SEGMENT_GLOBAL_START = parseInt(args["segment-global-start"], 10) || 0;
const SEGMENT_LYRIC_START  = parseInt(args["segment-lyric-start"], 10) || 0;
const SEGMENT_TEMP_DIR        = args["segment-temp-dir"] || "";
const SEGMENT_VIDEO_PATH      = args["segment-video-path"] || "";
const SEGMENT_TOTAL_FRAMES    = parseInt(args["segment-total-frames"], 10) || 0;

// ─────────────────────────────────────────
// 日志 / 进度工具
// ─────────────────────────────────────────

function ts() { return new Date().toISOString().slice(11, 19); }

function logEvent(msg) {
  console.log(msg);
}

function reportProgress(payload) {
  // 被 orchestrator 和 worker 用来向上游发送结构化进度
  logEvent(`[render-event] ${JSON.stringify(payload)}`);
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
// Orchestrator 模式
// ─────────────────────────────────────────

async function runOrchestrator() {
  logEvent(`[orchestrator] 启动，并发度=${CONCURRENCY}，overlap=${OVERLAP_MS}ms`);
  logEvent(`[orchestrator] 编码器=${ENCODER.label}，容器=.${ENCODER.extension}`);
  logEvent(`[orchestrator] 输出目录 ${JOB_TEMP_DIR}`);

  // ── 1. 解析 TTML ──
  const raw = fs.readFileSync(path.resolve(__dirname, TTML_PATH), "utf-8");
  const lastEndMs = parseLastTtmlTimestampMs(raw, "end");
  if (lastEndMs === null) {
    console.error(`[orchestrator] TTML 解析失败`);
    process.exit(1);
  }
  const lyricStartTime = parseTtmlTimestampMs(raw, "p", "begin") ?? 0;
  const globalStartMs = 0;
  const defaultWarmupStartMs = Math.min(lyricStartTime - 10000, -10000);
  const durationMs = (lastEndMs + END_PADDING_MS) - globalStartMs;
  const totalGlobalFrames = Math.ceil(durationMs / MS_PER_FRAME);

  logEvent(`[orchestrator] 歌词时长 ${(durationMs/1000).toFixed(1)}s，总帧数 ${totalGlobalFrames}`);

  // ── 2. Segment 规划：按并发数平均分配，每个 worker 负责等量帧 ──
  const segmentCount = CONCURRENCY;
  const segmentLengthFrames = Math.ceil(totalGlobalFrames / segmentCount);

  const segments = [];
  for (let i = 0; i < segmentCount; i++) {
    const outputStartFrame = i * segmentLengthFrames;
    const outputEndFrameExclusive = Math.min((i + 1) * segmentLengthFrames, totalGlobalFrames);
    const outputStartMs = globalStartMs + outputStartFrame * MS_PER_FRAME;
    const outputEndMsExclusive = globalStartMs + outputEndFrameExclusive * MS_PER_FRAME;
    const renderStartMs = Math.max(globalStartMs, outputStartMs - OVERLAP_MS);
    const warmupStartMs = Math.min(defaultWarmupStartMs, renderStartMs);
    const renderStartFrame = Math.round((renderStartMs - globalStartMs) / MS_PER_FRAME);
    const frameCount = outputEndFrameExclusive - outputStartFrame;
    const tempDir = `${JOB_TEMP_DIR}/segment-${String(i).padStart(3, "0")}`;
    const videoPath = `${JOB_TEMP_DIR}/segment-${String(i).padStart(3, "0")}.mov`;

    segments.push({
      segmentIndex: i,
      outputStartFrame,
      outputEndFrameExclusive,
      outputStartMs,
      outputEndMsExclusive,
      warmupStartMs,
      renderStartMs,
      renderStartFrame,
      frameCount,
      tempDir,
      videoPath,
      status: "queued",
    });
  }

  logEvent(`[orchestrator] 切分 ${segments.length} 个 segment`);
  reportProgress({ type: "planning-done", totalSegments: segmentCount, totalGlobalFrames, segments: segments.map(s => ({
    segmentIndex: s.segmentIndex, outputStartFrame: s.outputStartFrame, outputEndFrameExclusive: s.outputEndFrameExclusive,
  })) });

  // ── 3. 启动 orchestrator 专属服务器 ──
  try {
    fs.mkdirSync(JOB_TEMP_DIR, { recursive: true });
  } catch (err) {
    logEvent(`[orchestrator] 临时目录创建失败: ${err.message}`);
  }

  let orchestratorServer = null;
  try {
    logEvent(`[orchestrator] 启动专属服务器...`);
    const serverReady = await new Promise((resolve, reject) => {
      orchestratorServer = spawn(process.execPath, [
        path.join(__dirname, "index.js"),
        `--port=${SERVER_PORT}`,
        `--ttml=${TTML_PATH}`,
      ], {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "pipe"],
      });
      let ready = false;
      const onData = (data) => {
        if (!ready && data.toString().includes("本地服务器已启动")) { ready = true; resolve(); }
      };
      orchestratorServer.stdout.on("data", onData);
      orchestratorServer.stderr.on("data", onData);
      orchestratorServer.on("error", reject);
      orchestratorServer.on("exit", (code) => {
        if (!ready) reject(new Error(`服务器退出 ${code}`));
      });
      setTimeout(() => reject(new Error("服务器启动超时")), 10000);
    });
    logEvent(`[orchestrator] 服务器已就绪`);
  } catch (err) {
    logEvent(`[orchestrator] 服务器启动失败: ${err.message}，尝试复用...`);
  }

  // ── 4. 启动 Worker ──
  try {
  const abortFlag = { value: false };
  const activeWorkers = new Map(); // pid -> segmentIndex
  let completedCount = 0;

  async function startWorkers() {
    let started = 0;
    const startIdx = () => {
      for (let i = 0; i < segments.length; i++) {
        if (segments[i].status === "queued") return i;
      }
      return -1;
    };

    while (true) {
      if (abortFlag.value) break;
      const idx = startIdx();
      if (idx === -1) break; // 全都调度完了
      while (activeWorkers.size >= CONCURRENCY) {
        await new Promise(r => setTimeout(r, 500));
        if (abortFlag.value) break;
      }
      if (abortFlag.value) break;

      const seg = segments[idx];
      seg.status = "warming";
      reportProgress({ type: "segment-status", segmentIndex: seg.segmentIndex, status: "warming" });

      const child = spawn("node", [
        path.join(__dirname, "render.js"),
        `--mode=worker`,
        `--worker-id=${seg.segmentIndex}`,
        `--segment-index=${seg.segmentIndex}`,
        `--segment-total=${segmentCount}`,
        `--segment-output-start=${seg.outputStartFrame}`,
        `--segment-output-end=${seg.outputEndFrameExclusive}`,
        `--segment-render-start=${seg.renderStartMs}`,
        `--segment-warmup-start=${seg.warmupStartMs}`,
        `--segment-global-start=${globalStartMs}`,
        `--segment-lyric-start=${lyricStartTime}`,
        `--segment-total-frames=${totalGlobalFrames}`,
        `--segment-temp-dir=${seg.tempDir}`,
        `--segment-video-path=${seg.videoPath}`,
        `--width=${WIDTH}`, `--height=${HEIGHT}`, `--fps=${FPS}`, `--output=${OUTPUT}`,
        `--encoder=${ENCODER.id}`,
        `--ttml=${TTML_PATH}`, `--visible-lines=${VISIBLE_LINES}`, `--align-position=${ALIGN_POSITION}`,
        `--server-port=${SERVER_PORT}`, `--server-host=${SERVER_HOST}`,
        ...(ORIG_FONT_FAMILY ? [`--orig-font-family=${ORIG_FONT_FAMILY}`] : []),
        ...(TRANS_FONT_FAMILY ? [`--trans-font-family=${TRANS_FONT_FAMILY}`] : []),
        ...(ORIG_FONT_SIZE ? [`--orig-font-size=${ORIG_FONT_SIZE}`] : []),
        ...(TRANS_FONT_SIZE ? [`--trans-font-size=${TRANS_FONT_SIZE}`] : []),
        ...(ORIG_FONT_WEIGHT ? [`--orig-font-weight=${ORIG_FONT_WEIGHT}`] : []),
        ...(TRANS_FONT_WEIGHT ? [`--trans-font-weight=${TRANS_FONT_WEIGHT}`] : []),
        ...(STROKE_ENABLED ? [`--stroke-enabled=1`, `--stroke-color=${STROKE_COLOR}`, `--stroke-width=${STROKE_WIDTH}`] : []),
        ...(SHADOW_ENABLED ? [`--shadow-enabled=1`, `--shadow-offset-x=${SHADOW_OFFSET_X}`, `--shadow-offset-y=${SHADOW_OFFSET_Y}`, `--shadow-blur=${SHADOW_BLUR}`, `--shadow-opacity=${SHADOW_OPACITY}`] : []),
      ], {
        cwd: __dirname,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, __WORKER_ID__: String(seg.segmentIndex) },
      });

      activeWorkers.set(child.pid, seg.segmentIndex);
      seg.status = "rendering";
      reportProgress({ type: "segment-status", segmentIndex: seg.segmentIndex, status: "rendering" });

      child.stdout.on("data", (data) => {
        const text = data.toString();
        const lines = text.split("\n").filter(l => l.trim());
        for (const line of lines) {
          if (line.startsWith("[render-event]")) {
            try {
              const evt = JSON.parse(line.replace("[render-event]", "").trim());
              handleWorkerEvent(evt);
            } catch (_) {}
          }
        }
      });

      child.stderr.on("data", (data) => {
        const text = data.toString();
        const lines = text.split("\n").filter(l => l.trim());
        for (const line of lines) {
          logEvent(`[worker-${seg.segmentIndex}] [stderr] ${line}`);
        }
      });

      child.on("exit", (code) => {
        const segIdx = seg.segmentIndex;
        activeWorkers.delete(child.pid);
        if (code === 0) {
          completedCount++;
          segments[segIdx].status = "done";
          reportProgress({ type: "segment-status", segmentIndex: segIdx, status: "done" });
        } else {
          logEvent(`[orchestrator] worker ${segIdx} 以退出码 ${code} 终止`);
          abortFlag.value = true;
          for (const pid of activeWorkers.keys()) {
            try { execSync(`taskkill /F /T /PID ${pid}`, { stdio: "ignore" }); } catch (_) {}
          }
        }
      });
    }
  }

  function handleWorkerEvent(evt) {
    switch (evt.type) {
      case "worker-progress":
        reportProgress({
          type: "worker-progress",
          workerId: evt.workerId,
          segmentIndex: evt.segmentIndex,
          currentFrames: evt.localFrames,
          totalFrames: evt.localTotal,
          percent: evt.percent,
          elapsed: evt.elapsed,
          eta: evt.eta,
        });
        break;
      case "worker-complete":
        reportProgress({ type: "segment-complete", segmentIndex: evt.segmentIndex, videoPath: evt.videoPath });
        break;
    }
  }

  // ── 5. 等待所有 worker 完成 ──
  await startWorkers();

  // 等待所有子进程真正退出（activeWorkers 清空）
  while (activeWorkers.size > 0) {
    await new Promise(r => setTimeout(r, 500));
  }
  logEvent(`[orchestrator] 所有 worker 已退出`);

  // ── 6. 串行编码各段 ProRes（避免多进程并发编码卡死/内存爆炸） ──
  logEvent(`[orchestrator] 所有段截图完成，开始串行编码 ${ENCODER.label}...`);
  reportProgress({ type: "phase", phase: "encoding" });

  const sortedSegmentsForFinalEncode = segments.slice().sort((a, b) => a.segmentIndex - b.segmentIndex);
  const finalFramesDir = path.join(JOB_TEMP_DIR, "frames");
  fs.mkdirSync(finalFramesDir, { recursive: true });

  logEvent(`[orchestrator] Assembling ${totalGlobalFrames} PNG frames for one-pass encode...`);
  reportProgress({ type: "phase", phase: "assembling" });
  for (const seg of sortedSegmentsForFinalEncode) {
    const expected = seg.outputEndFrameExclusive - seg.outputStartFrame;
    for (let i = 0; i < expected; i++) {
      const src = path.join(seg.tempDir, `frame_${String(i).padStart(6, "0")}.png`);
      const dst = path.join(finalFramesDir, `frame_${String(seg.outputStartFrame + i).padStart(6, "0")}.png`);
      if (!fs.existsSync(src)) throw new Error(`Missing rendered frame: ${src}`);
      fs.copyFileSync(src, dst);
    }
    try { fs.rmSync(seg.tempDir, { recursive: true, force: true }); } catch (_) {}
  }

  logEvent(`[orchestrator] Encoding final movie in one pass...`);
  reportProgress({ type: "phase", phase: "encoding" });
  try {
    execSync(
      buildImageSequenceEncodeCommand({
        fps: FPS,
        inputPattern: `${finalFramesDir}/frame_%06d.png`,
        output: OUTPUT,
        encoder: ENCODER,
      }),
      { stdio: "inherit" }
    );
    logEvent(`[orchestrator] Completed: ${OUTPUT}`);
  } catch (err) {
    logEvent(`[orchestrator] final encode failed: ${err.message}`);
    process.exit(1);
  }

  try { fs.rmSync(JOB_TEMP_DIR, { recursive: true, force: true }); } catch (_) {}
  reportProgress({ type: "orchestrator-complete", outputPath: OUTPUT });
  return;

  const sortedSegments = segments.slice().sort((a, b) => a.segmentIndex - b.segmentIndex);
  for (const seg of sortedSegments) {
    logEvent(`[orchestrator] 编码段 ${seg.segmentIndex} → ${seg.videoPath}...`);
    reportProgress({ type: "encoding-segment", segmentIndex: seg.segmentIndex });
    try {
      execSync(
        `ffmpeg -framerate ${FPS} -i "${seg.tempDir}/frame_%06d.png" ` +
        `-c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -y "${seg.videoPath}"`,
        { stdio: "inherit" }
      );
      // 编码完成后立即清理该段的 PNG 帧，释放磁盘空间
      try { fs.rmSync(seg.tempDir, { recursive: true }); } catch (_) {}
      logEvent(`[orchestrator] 段 ${seg.segmentIndex} 编码完成`);
      reportProgress({ type: "encoding-segment-done", segmentIndex: seg.segmentIndex });
    } catch (err) {
      logEvent(`[orchestrator] 段 ${seg.segmentIndex} 编码失败：${err.message}`);
      process.exit(1);
    }
  }

  // ── 7. ffmpeg concat ──
  logEvent(`[orchestrator] 所有段编码完成，开始拼接...`);
  reportProgress({ type: "phase", phase: "concat" });

  const concatListPath = path.join(JOB_TEMP_DIR, "concat.txt");
  const concatContent = sortedSegments
    .map(s => `file '${s.videoPath}'`)
    .join("\n");
  fs.writeFileSync(concatListPath, concatContent);

  logEvent(`[orchestrator] 合并 ${segments.length} 个段为 ${OUTPUT}...`);
  try {
    execSync(
      `ffmpeg -f concat -safe 0 -i "${concatListPath}" -c copy -y "${OUTPUT}"`,
      { stdio: "inherit" }
    );
    logEvent(`[orchestrator] 完成！→ ${OUTPUT}`);
  } catch (err) {
    logEvent(`[orchestrator] concat 失败：${err.message}`);
  }

  // ── 8. 清理临时目录 ──
  try { fs.rmSync(JOB_TEMP_DIR, { recursive: true }); } catch (_) {}

  reportProgress({ type: "orchestrator-complete", outputPath: OUTPUT });
  } finally {
    if (orchestratorServer && !orchestratorServer.killed) {
      try { orchestratorServer.kill(); } catch (_) {}
    }
  }
}

// ─────────────────────────────────────────
// Worker 模式
// ─────────────────────────────────────────

async function runWorker() {
  process.env.__WORKER_ID__ = WORKER_ID;

  const { renderSegment } = require("./render-core.js");

  const segment = {
    segmentIndex: SEGMENT_INDEX,
    outputStartFrame: SEGMENT_OUTPUT_START,
    outputEndFrameExclusive: SEGMENT_OUTPUT_END,
    outputStartMs: SEGMENT_GLOBAL_START + SEGMENT_OUTPUT_START * MS_PER_FRAME,
    warmupStartMs: SEGMENT_WARMUP_START,
    renderStartMs: SEGMENT_RENDER_START,
    lyricStartTime: SEGMENT_LYRIC_START,
    globalStartMs: SEGMENT_GLOBAL_START,
    msPerFrame: MS_PER_FRAME,
    prerollMs: PREROLL_MS,
    totalGlobalFrames: SEGMENT_TOTAL_FRAMES,
    tempDir: SEGMENT_TEMP_DIR,
    videoPath: SEGMENT_VIDEO_PATH,
  };

  const config = {
    width: WIDTH, height: HEIGHT, fps: FPS,
    ttmlPath: TTML_PATH, visibleLines: VISIBLE_LINES, alignPosition: ALIGN_POSITION,
    encoder: ENCODER.id,
    origFontFamily: ORIG_FONT_FAMILY, transFontFamily: TRANS_FONT_FAMILY,
    origFontSize: ORIG_FONT_SIZE, transFontSize: TRANS_FONT_SIZE,
    origFontWeight: ORIG_FONT_WEIGHT, transFontWeight: TRANS_FONT_WEIGHT,
    stroke: STROKE_ENABLED ? { enabled: true, color: STROKE_COLOR, width: STROKE_WIDTH } : { enabled: false },
    shadow: SHADOW_ENABLED ? { enabled: true, offsetX: SHADOW_OFFSET_X, offsetY: SHADOW_OFFSET_Y, blur: SHADOW_BLUR, opacity: SHADOW_OPACITY } : { enabled: false },
    serverPort: SERVER_PORT, serverUrl: SERVER_URL,
    logEvent,
    reportProgress,
    abortFlag: { value: false },
  };

  try {
    fs.mkdirSync(SEGMENT_TEMP_DIR, { recursive: true });
    await renderSegment(config, segment);
  } catch (err) {
    logEvent(`[worker-${WORKER_ID}] 错误: ${err.message}`);
    process.exit(1);
  }
}

// ─────────────────────────────────────────
// Single 模式（向后兼容原单线程路径）
// ─────────────────────────────────────────

async function runSingle() {
  const { renderFullMovie } = require("./render-core.js");

  const config = {
    width: WIDTH, height: HEIGHT, fps: FPS,
    output: OUTPUT, ttmlPath: TTML_PATH, visibleLines: VISIBLE_LINES, alignPosition: ALIGN_POSITION,
    encoder: ENCODER.id,
    origFontFamily: ORIG_FONT_FAMILY, transFontFamily: TRANS_FONT_FAMILY,
    origFontSize: ORIG_FONT_SIZE, transFontSize: TRANS_FONT_SIZE,
    origFontWeight: ORIG_FONT_WEIGHT, transFontWeight: TRANS_FONT_WEIGHT,
    stroke: STROKE_ENABLED ? { enabled: true, color: STROKE_COLOR, width: STROKE_WIDTH } : { enabled: false },
    shadow: SHADOW_ENABLED ? { enabled: true, offsetX: SHADOW_OFFSET_X, offsetY: SHADOW_OFFSET_Y, blur: SHADOW_BLUR, opacity: SHADOW_OPACITY } : { enabled: false },
    serverPort: SERVER_PORT, serverUrl: SERVER_URL,
    logEvent,
    reportProgress,
  };

  await renderFullMovie(config);
}

// ─────────────────────────────────────────
// 主入口
// ─────────────────────────────────────────

async function main() {
  logEvent(`[render] 模式=${MODE}，参数解析完成`);

  if (MODE === "orchestrator") {
    await runOrchestrator();
  } else if (MODE === "worker") {
    await runWorker();
  } else {
    await runSingle();
  }
}

main().catch((err) => {
  console.error(`[render] 致命错误:`, err);
  process.exit(1);
});
