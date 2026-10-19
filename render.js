"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const readline = require("readline");
const { spawn } = require("child_process");
const {
  renderSegment, renderFullMovie, getRenderEncoderById, getTtmlTiming,
  encodeImageSequence, ensureRenderServer, stopRenderServer, checkFfmpeg, END_PADDING_MS,
} = require("./render-core.js");

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const match = arg.match(/^--([\w-]+)=(.*)$/s);
    if (!match) throw new Error(`无效参数: ${arg}，应使用 --name=value`);
    args[match[1]] = match[2];
  }
  return args;
}

function numberArg(args, name, fallback, min = -Infinity, max = Infinity, integer = false) {
  const value = args[name] === undefined ? fallback : Number(args[name]);
  if ((args[name] !== undefined && !String(args[name]).trim()) || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isSafeInteger(value))) {
    throw new Error(`无效参数 --${name}=${args[name]}`);
  }
  return value;
}

function createConfig(args, signal) {
  const encoder = getRenderEncoderById(args.encoder);
  if (args.encoder && encoder.id !== args.encoder) throw new Error(`未知编码器: ${args.encoder}`);
  const serverPort = numberArg(args, "server-port", 3000, 1, 65535, true);
  const serverUrl = new URL(args["server-host"] || "http://localhost");
  if (!["http:", "https:"].includes(serverUrl.protocol) || serverUrl.username || serverUrl.password) throw new Error("无效 server-host");
  serverUrl.port = String(serverPort);
  return {
    width: numberArg(args, "width", 1920, 1, 16384, true),
    height: numberArg(args, "height", 1080, 1, 16384, true),
    fps: numberArg(args, "fps", 30, 1, 240),
    output: path.resolve(args.output || `output.${encoder.extension}`),
    ttmlPath: args.ttml || "./assets/test.ttml",
    visibleLines: numberArg(args, "visible-lines", 3, 1, 10, true),
    alignPosition: numberArg(args, "align-position", 0.5, 0, 1),
    encoder: encoder.id,
    origFontFamily: args["orig-font-family"] || "", transFontFamily: args["trans-font-family"] || "",
    origFontSize: args["orig-font-size"] || "", transFontSize: args["trans-font-size"] || "",
    origFontWeight: args["orig-font-weight"] || "", transFontWeight: args["trans-font-weight"] || "",
    origLineHeight: args["orig-line-height"] || "", transLineHeight: args["trans-line-height"] || "",
    stroke: {
      enabled: args["stroke-enabled"] === "1", color: args["stroke-color"] || "#000000",
      width: numberArg(args, "stroke-width", 3, 0),
    },
    shadow: {
      enabled: args["shadow-enabled"] === "1",
      offsetX: numberArg(args, "shadow-offset-x", 1), offsetY: numberArg(args, "shadow-offset-y", 2),
      blur: numberArg(args, "shadow-blur", 2, 0), opacity: numberArg(args, "shadow-opacity", 0.7, 0, 1),
    },
    unsungOpacity: numberArg(args, "unsung-opacity", 0.4, 0, 1),
    transOpacity: numberArg(args, "trans-opacity", 0.3, 0, 1),
    offsetX: numberArg(args, "offset-x", 0), offsetY: numberArg(args, "offset-y", 0),
    serverPort, serverUrl: serverUrl.origin,
    tempRoot: args["temp-root"] ? path.resolve(args["temp-root"]) : undefined,
    logEvent: console.log,
    reportProgress: (payload) => console.log(`[render-event] ${JSON.stringify(payload)}`),
    signal,
  };
}

function planSegments(totalFrames, concurrency, fps, overlapMs, lyricStartTime, tempRoot) {
  const segmentCount = Math.min(totalFrames, concurrency);
  const segments = [];
  for (let i = 0; i < segmentCount; i++) {
    // 按比例分配边界，确保每段非空且完整覆盖全片。
    const outputStartFrame = Math.floor(i * totalFrames / segmentCount);
    const outputEndFrameExclusive = Math.floor((i + 1) * totalFrames / segmentCount);
    const outputStartMs = outputStartFrame * 1000 / fps;
    segments.push({
      segmentIndex: i, outputStartFrame, outputEndFrameExclusive, outputStartMs,
      renderStartMs: Math.max(0, outputStartMs - overlapMs),
      warmupStartMs: Math.min(lyricStartTime - 10000, -10000),
      globalStartMs: 0, msPerFrame: 1000 / fps,
      tempDir: path.join(tempRoot, `segment-${i}`),
    });
  }
  return segments;
}

const terminatingChildren = new WeakMap();
function stopChild(child) {
  if (terminatingChildren.has(child)) return terminatingChildren.get(child);
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return Promise.resolve();
  const stopped = new Promise((resolve) => {
    const timeout = setTimeout(() => child.kill("SIGKILL"), 5000);
    child.once("close", () => { clearTimeout(timeout); resolve(); });
    if (process.platform === "win32") {
      const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
      killer.once("error", () => child.kill());
    } else child.kill("SIGTERM");
  });
  terminatingChildren.set(child, stopped);
  return stopped;
}

function runWorkerProcess(args, config, segment, segmentCount, totalFrames, children, abortController) {
  const workerArgs = {
    ...args, mode: "worker", "worker-id": segment.segmentIndex,
    "segment-index": segment.segmentIndex, "segment-total": segmentCount,
    "segment-output-start": segment.outputStartFrame, "segment-output-end": segment.outputEndFrameExclusive,
    "segment-render-start": segment.renderStartMs, "segment-warmup-start": segment.warmupStartMs,
    "segment-temp-dir": segment.tempDir, "segment-total-frames": totalFrames,
  };
  const child = spawn(process.execPath, [__filename,
    ...Object.entries(workerArgs).map(([key, value]) => `--${key}=${value}`)], {
    cwd: __dirname, stdio: ["ignore", "pipe", "pipe"], windowsHide: true,
  });
  children.add(child);
  config.reportProgress({ type: "segment-status", segmentIndex: segment.segmentIndex, status: "rendering" });
  return new Promise((resolve, reject) => {
    let completed = false;
    const stdout = readline.createInterface({ input: child.stdout });
    const stderr = readline.createInterface({ input: child.stderr });
    stdout.on("line", (line) => {
      if (!line.startsWith("[render-event] ")) return;
      let event;
      try { event = JSON.parse(line.slice(15)); } catch { return; }
      if (event.segmentIndex !== segment.segmentIndex) return;
      if (event.type === "worker-progress") config.reportProgress(event);
      if (event.type === "worker-complete") {
        completed = event.frameCount === segment.outputEndFrameExclusive - segment.outputStartFrame;
      }
    });
    stderr.on("line", (line) => config.logEvent(`[worker-${segment.segmentIndex}] ${line}`));
    const fail = (error) => {
      if (!config.signal.aborted) abortController.abort(error);
      reject(error);
    };
    child.once("error", fail);
    child.once("close", (code, signal) => {
      children.delete(child);
      stdout.close(); stderr.close();
      if (code !== 0 || !completed) {
        fail(new Error(`worker ${segment.segmentIndex} 失败 (${signal || code})，帧输出${completed ? "完整" : "不完整"}`));
      } else {
        config.reportProgress({ type: "segment-status", segmentIndex: segment.segmentIndex, status: "done" });
        resolve();
      }
    });
  });
}

async function runOrchestrator(args, config, abortController) {
  const concurrency = numberArg(args, "concurrency", os.availableParallelism(), 1, 256, true);
  const overlapMs = numberArg(args, "overlap-ms", 5000, 0);
  if (!checkFfmpeg()) throw new Error("未找到 ffmpeg，请先安装并加入 PATH");
  const timing = getTtmlTiming(fs.readFileSync(path.resolve(__dirname, config.ttmlPath), "utf8"));
  const totalFrames = Math.ceil((timing.lastEndMs + END_PADDING_MS) * config.fps / 1000);
  if (config.tempRoot) fs.mkdirSync(config.tempRoot, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(config.tempRoot || path.dirname(config.output), "amll-render-job-"));
  const segments = planSegments(totalFrames, concurrency, config.fps, overlapMs, timing.lyricStartTime, tempRoot);
  const children = new Set();
  let server;
  const abort = () => { for (const child of children) void stopChild(child); };
  config.signal.addEventListener("abort", abort, { once: true });
  try {
    config.logEvent(`[orchestrator] ${segments.length} 个片段，共 ${totalFrames} 帧，编码器 ${config.encoder}`);
    config.reportProgress({ type: "planning-done", totalSegments: segments.length, totalGlobalFrames: totalFrames,
      segments: segments.map(({ segmentIndex, outputStartFrame, outputEndFrameExclusive }) => ({ segmentIndex, outputStartFrame, outputEndFrameExclusive })),
    });
    server = await ensureRenderServer(config);
    config.signal.throwIfAborted();
    const results = await Promise.allSettled(segments.map((segment) =>
      runWorkerProcess(args, config, segment, segments.length, totalFrames, children, abortController)));
    const failure = results.find((result) => result.status === "rejected");
    if (failure) throw failure.reason;
    config.signal.throwIfAborted();

    const framesDir = path.join(tempRoot, "frames");
    fs.mkdirSync(framesDir);
    config.reportProgress({ type: "phase", phase: "assembling" });
    let assembledFrames = 0;
    for (const segment of segments) {
      for (let i = 0; i < segment.outputEndFrameExclusive - segment.outputStartFrame; i++) {
        config.signal.throwIfAborted();
        const filename = (frame) => `frame_${String(frame).padStart(6, "0")}.png`;
        fs.renameSync(path.join(segment.tempDir, filename(i)), path.join(framesDir, filename(segment.outputStartFrame + i)));
        assembledFrames++;
        if (assembledFrames % 200 === 0 || assembledFrames === totalFrames) {
          config.reportProgress({ type: "assembling-progress", current: assembledFrames, total: totalFrames });
          await new Promise(setImmediate);
        }
      }
    }
    config.reportProgress({ type: "phase", phase: "encoding" });
    await encodeImageSequence({ fps: config.fps, inputPattern: path.join(framesDir, "frame_%06d.png"),
      output: config.output, encoder: getRenderEncoderById(config.encoder), totalFrames,
      logEvent: config.logEvent, reportProgress: config.reportProgress, signal: config.signal, tempRoot,
    });
    config.reportProgress({ type: "orchestrator-complete", outputPath: config.output });
    config.logEvent(`[orchestrator] Completed: ${config.output}`);
  } finally {
    config.signal.removeEventListener("abort", abort);
    await Promise.allSettled([...children].map(stopChild));
    await stopRenderServer(server);
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
}

async function runWorker(args, config) {
  const totalFrames = numberArg(args, "segment-total-frames", 0, 1, Number.MAX_SAFE_INTEGER, true);
  const outputStartFrame = numberArg(args, "segment-output-start", 0, 0, totalFrames - 1, true);
  const outputEndFrameExclusive = numberArg(args, "segment-output-end", 0, outputStartFrame + 1, totalFrames, true);
  if (outputEndFrameExclusive <= outputStartFrame || !args["segment-temp-dir"]) throw new Error("worker 缺少有效片段参数");
  const segment = {
    segmentIndex: numberArg(args, "segment-index", 0, 0, 255, true),
    outputStartFrame, outputEndFrameExclusive, outputStartMs: outputStartFrame * 1000 / config.fps,
    renderStartMs: numberArg(args, "segment-render-start", 0, 0, outputStartFrame * 1000 / config.fps),
    warmupStartMs: numberArg(args, "segment-warmup-start", -10000),
    globalStartMs: 0, msPerFrame: 1000 / config.fps,
    tempDir: path.resolve(args["segment-temp-dir"]),
  };
  fs.mkdirSync(segment.tempDir, { recursive: true });
  await renderSegment(config, segment);
}

async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const mode = args.mode || "single";
  if (!["single", "orchestrator", "worker"].includes(mode)) throw new Error(`未知渲染模式: ${mode}`);
  const abortController = new AbortController();
  const abort = () => abortController.abort(new Error("渲染已取消"));
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  try {
    const config = createConfig(args, abortController.signal);
    if (mode === "orchestrator") await runOrchestrator(args, config, abortController);
    else if (mode === "worker") await runWorker(args, config);
    else await renderFullMovie(config);
  } finally {
    process.removeListener("SIGINT", abort);
    process.removeListener("SIGTERM", abort);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(`[render] 致命错误: ${err.message}`);
    process.exitCode = 1;
  });
}

module.exports = { parseArgs, numberArg, createConfig, planSegments, main };
