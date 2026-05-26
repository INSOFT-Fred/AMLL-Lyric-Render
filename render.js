/**
 * AMLL Lyric Render — 渲染引擎
 *
 * 并行分段模式：将总帧数拆分为若干分段，
 * 每段独立启动服务器 + 无头浏览器并发渲染，
 * 全部完成后由 ffmpeg 按帧序号合并输出。
 *
 * 用法：
 *   node render.js [--flag=value ...]
 *   node render.js --workers=4        # 手动指定分段数
 *   node render.js --workers=1        # 强制单进程
 *
 * 完整参数列表见 README.md。
 */

const puppeteer  = require("puppeteer");
const fs         = require("fs");
const path       = require("path");
const os         = require("os");
const { execSync, spawn } = require("child_process");

// ═══════════════════════════════════════════════════════════
//  CLI 参数解析
// ═══════════════════════════════════════════════════════════

const args = {};
process.argv.slice(2).forEach((a) => {
  const m = a.match(/^--(\w[\w-]*)=(.+)$/);
  if (m) args[m[1]] = m[2];
});

const WIDTH             = parseInt(args.width, 10)            || 1920;
const HEIGHT            = parseInt(args.height, 10)           || 1080;
const FPS               = parseInt(args.fps, 10)              || 30;
const OUTPUT            = args.output                         || "output.mov";
const TTML_PATH         = args.ttml                           || "./assets/test.ttml";
const VISIBLE_LINES     = parseInt(args["visible-lines"], 10) || 3;
const ORIG_FONT_SIZE    = args["orig-font-size"]              || "";
const TRANS_FONT_SIZE   = args["trans-font-size"]             || "";
const ORIG_FONT_WEIGHT  = args["orig-font-weight"]            || "";
const TRANS_FONT_WEIGHT = args["trans-font-weight"]           || "";
const STROKE_ENABLED    = args["stroke-enabled"] === "1";
const STROKE_COLOR      = args["stroke-color"]                || "#000000";
const STROKE_WIDTH      = parseFloat(args["stroke-width"])    || 3;
const SHADOW_ENABLED    = args["shadow-enabled"] === "1";
const SHADOW_OFFSET_X   = parseFloat(args["shadow-offset-x"]) || 1;
const SHADOW_OFFSET_Y   = parseFloat(args["shadow-offset-y"]) || 2;
const SHADOW_BLUR       = parseFloat(args["shadow-blur"])     || 2;
const SHADOW_OPACITY    = parseFloat(args["shadow-opacity"])  || 0.7;
const SERVER_PORT       = parseInt(args["server-port"], 10)   || 3000;
const SERVER_HOST       = args["server-host"]                 || "http://localhost";
const SERVER_URL        = `${SERVER_HOST}:${SERVER_PORT}`;

// 并行参数
const WORKERS_REQUESTED = parseInt(args["workers"], 10)       || 0; // 0 = 自动检测

// Worker 专属参数（由 Orchestrator 传入）
const WORKER_MODE     = args["worker-mode"] === "1";
const SEG_INDEX       = parseInt(args["segment-index"], 10)       || 0;
const SEG_START_FRAME = parseInt(args["segment-start-frame"], 10) || 0;
const SEG_FRAME_COUNT = parseInt(args["segment-frame-count"], 10) || 0;

const FRAME_DIR    = path.join(__dirname, "frames_cache");
const MS_PER_FRAME = 1000 / FPS;

// ═══════════════════════════════════════════════════════════
//  构建页面 URL（所有参数通过 query string 传递）
// ═══════════════════════════════════════════════════════════

function buildPageUrl() {
  const params = new URLSearchParams();
  params.set("visibleLines", String(VISIBLE_LINES));
  params.set("ttmlPath", TTML_PATH);
  if (ORIG_FONT_SIZE)    params.set("origFontSize", ORIG_FONT_SIZE);
  if (TRANS_FONT_SIZE)   params.set("transFontSize", TRANS_FONT_SIZE);
  if (ORIG_FONT_WEIGHT)  params.set("origFontWeight", ORIG_FONT_WEIGHT);
  if (TRANS_FONT_WEIGHT) params.set("transFontWeight", TRANS_FONT_WEIGHT);
  if (STROKE_ENABLED) {
    params.set("strokeEnabled", "1");
    params.set("strokeColor", STROKE_COLOR);
    params.set("strokeWidth", String(STROKE_WIDTH));
  }
  if (SHADOW_ENABLED) {
    params.set("shadowEnabled", "1");
    params.set("shadowOffsetX", String(SHADOW_OFFSET_X));
    params.set("shadowOffsetY", String(SHADOW_OFFSET_Y));
    params.set("shadowBlur", String(SHADOW_BLUR));
    params.set("shadowOpacity", String(SHADOW_OPACITY));
  }
  return `${SERVER_URL}/?${params.toString()}`;
}

// ═══════════════════════════════════════════════════════════
//  工具函数
// ═══════════════════════════════════════════════════════════

function parseTTMLDuration(ttml) {
  const matches = [...ttml.matchAll(/end="(\d+):(\d+)\.(\d+)"/g)];
  if (matches.length === 0) return 0;
  const last = matches[matches.length - 1];
  const mm  = parseInt(last[1], 10);
  const ss  = parseInt(last[2], 10);
  const mmm = parseInt(last[3].padEnd(3, "0"), 10);
  return mm * 60000 + ss * 1000 + mmm + 2000;
}

function checkFfmpeg() {
  try { execSync("ffmpeg -version", { stdio: "pipe" }); return true; }
  catch { return false; }
}

function ts() {
  return new Date().toISOString().slice(11, 19);
}

function fatal(err) {
  console.error(`[render] ${ts()} 致命错误:`, err);
  process.exit(1);
}

// ═══════════════════════════════════════════════════════════
//  入口
// ═══════════════════════════════════════════════════════════

if (WORKER_MODE) {
  runWorker().catch(fatal);
} else {
  runOrchestrator().catch(fatal);
}

// ═══════════════════════════════════════════════════════════
//  分段数算法
// ═══════════════════════════════════════════════════════════

function determineWorkerCount(totalFrames, fps) {
  if (WORKERS_REQUESTED > 0) return Math.max(1, WORKERS_REQUESTED);

  const cpuCount = os.cpus().length;
  // 每段至少 5 秒帧量，以摊销浏览器启动开销
  const minFramesPerSeg = fps * 5;
  const maxByContent    = Math.floor(totalFrames / minFramesPerSeg);

  // 不超过逻辑核数，最多 8 段（防止内存耗尽，每实例约 200–500 MB）
  const hardCap = Math.min(cpuCount, 8);
  return Math.max(1, Math.min(hardCap, maxByContent));
}

// ═══════════════════════════════════════════════════════════
//  Orchestrator（协调者）
// ═══════════════════════════════════════════════════════════

async function runOrchestrator() {
  // ── 1. 解析 TTML，计算总帧数 ──
  const raw         = fs.readFileSync(path.resolve(__dirname, TTML_PATH), "utf-8");
  const durationMs  = parseTTMLDuration(raw);
  const totalFrames = Math.ceil(durationMs / MS_PER_FRAME);

  // ── 2. 确定分段数 ──
  const workerCount = determineWorkerCount(totalFrames, FPS);

  // ── 3. 均匀分段（无缝、无重叠） ──
  // floor(total/N) 帧/段，余数分配给前 r 段（各 +1 帧）
  const base      = Math.floor(totalFrames / workerCount);
  const remainder = totalFrames % workerCount;
  let   cursor    = 0;
  const segments  = [];
  for (let i = 0; i < workerCount; i++) {
    const count = base + (i < remainder ? 1 : 0);
    segments.push({
      index:      i,
      startFrame: cursor,
      frameCount: count,
      port:       SERVER_PORT + 1 + i, // 与预览服务器端口错开
    });
    cursor += count;
  }
  // cursor === totalFrames（断言）

  // ── 4. 打印配置表头 ──
  console.log(`[render] ${ts()} ──────────────────────────────────────`);
  console.log(`[render] 分辨率      : ${WIDTH}x${HEIGHT}`);
  console.log(`[render] 帧率        : ${FPS} fps (${MS_PER_FRAME.toFixed(1)} ms/帧)`);
  console.log(`[render] 歌词文件    : ${TTML_PATH}`);
  console.log(`[render] 歌词时长    : ${(durationMs / 1000).toFixed(1)} s`);
  console.log(`[render] 总帧数      : ${totalFrames}`);
  console.log(`[render] 可见行数    : ${VISIBLE_LINES}`);
  if (ORIG_FONT_SIZE)    console.log(`[render] 原词字号    : ${ORIG_FONT_SIZE}`);
  if (TRANS_FONT_SIZE)   console.log(`[render] 翻译字号    : ${TRANS_FONT_SIZE}`);
  if (ORIG_FONT_WEIGHT)  console.log(`[render] 原词字重    : ${ORIG_FONT_WEIGHT}`);
  if (TRANS_FONT_WEIGHT) console.log(`[render] 翻译字重    : ${TRANS_FONT_WEIGHT}`);
  if (STROKE_ENABLED)    console.log(`[render] 描边        : ${STROKE_WIDTH}px ${STROKE_COLOR}`);
  if (SHADOW_ENABLED)    console.log(`[render] 阴影        : ${SHADOW_OFFSET_X}px ${SHADOW_OFFSET_Y}px ${SHADOW_BLUR}px ${SHADOW_OPACITY}`);
  console.log(`[render] 输出        : ${OUTPUT}`);
  console.log(`[render] ──────────────────────────────────────`);

  if (workerCount > 1) {
    console.log(`[render] 并行分段    : ${workerCount} 段 (检测到 ${os.cpus().length} 个逻辑核心)`);
    for (const seg of segments) {
      const end = seg.startFrame + seg.frameCount - 1;
      console.log(
        `[render]   分段 ${seg.index}: ` +
        `帧 ${seg.startFrame}–${end} ` +
        `(${seg.frameCount} 帧) | 端口 ${seg.port}`
      );
    }
  } else {
    console.log(`[render] 运行模式    : 单进程（帧数较少，无需并行）`);
  }
  console.log(`[render] ──────────────────────────────────────`);

  // ── 5. 清理并创建帧缓存目录 ──
  if (fs.existsSync(FRAME_DIR)) fs.rmSync(FRAME_DIR, { recursive: true });
  fs.mkdirSync(FRAME_DIR, { recursive: true });

  // ── 6. 并发启动所有 Worker ──
  const orchStart        = Date.now();
  const workerFramesDone = new Array(workerCount).fill(0);
  const activeWorkers    = [];
  let   lastAggTime      = 0;

  // 信号处理：清理所有子进程后退出
  const killAll = () => {
    for (const wp of activeWorkers) {
      if (!wp.killed) {
        try {
          if (process.platform === "win32") {
            execSync(`taskkill /F /T /PID ${wp.pid}`, { stdio: "ignore" });
          } else {
            wp.kill("SIGTERM");
          }
        } catch (_) {}
      }
    }
  };
  process.once("SIGTERM", () => { killAll(); process.exit(0); });
  process.once("SIGINT",  () => { killAll(); process.exit(0); });

  const progressRe =
    /\[render\].*?(\d+)\/(\d+)\s*\((\d+\.?\d*)%\).*?elapsed\s+(\d+)s\s*\|\s*ETA\s+(\d+)s/;

  const workerPromises = segments.map((seg) => new Promise((resolve, reject) => {
    // 透传全部原始参数，追加 Worker 专属参数（重复 key 取最后值，端口自动覆盖）
    const passthroughArgv = process.argv.slice(2).filter(
      (a) => !a.startsWith("--workers=")
    );
    const workerArgv = [
      path.join(__dirname, "render.js"),
      ...passthroughArgv,
      "--worker-mode=1",
      `--segment-index=${seg.index}`,
      `--segment-start-frame=${seg.startFrame}`,
      `--segment-frame-count=${seg.frameCount}`,
      `--server-port=${seg.port}`,  // 覆盖原 --server-port
    ];

    const wp = spawn(process.execPath, workerArgv, {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
    });
    activeWorkers.push(wp);

    wp.stdout.on("data", (data) => {
      const lines = data.toString().split("\n");
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (!line) continue;

        // 提取进度更新聚合统计
        const m = line.match(progressRe);
        if (m) {
          workerFramesDone[seg.index] = parseInt(m[1], 10);
          const now = Date.now();
          if (now - lastAggTime >= 300) {
            lastAggTime = now;
            const totalDone = workerFramesDone.reduce((a, b) => a + b, 0);
            const elapsed   = (now - orchStart) / 1000;
            const pct       = ((totalDone / totalFrames) * 100).toFixed(1);
            const eta       = totalDone > 0
              ? (elapsed / totalDone) * (totalFrames - totalDone)
              : 0;
            // 聚合进度行：触发 render-manager.js 进度正则
            console.log(
              `[render] ${ts()} ${totalDone}/${totalFrames} (${pct}%) | ` +
              `elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
            );
          }
        }

        // 将 [render] 替换为 [seg N/M]，转发给父进程（不触发进度正则）
        process.stdout.write(
          line.replace("[render]", `[seg ${seg.index}/${workerCount}]`) + "\n"
        );
      }
    });

    wp.stderr.on("data", (data) => {
      const lines = data.toString().split("\n");
      for (const rawLine of lines) {
        const line = rawLine.trimEnd();
        if (line) {
          process.stdout.write(`[seg ${seg.index}/${workerCount}][err] ${line}\n`);
        }
      }
    });

    wp.on("exit", (code) => {
      const idx = activeWorkers.indexOf(wp);
      if (idx !== -1) activeWorkers.splice(idx, 1);
      if (code === 0) resolve(seg.index);
      else reject(new Error(`分段 ${seg.index} 渲染失败 (exit ${code})`));
    });

    wp.on("error", (err) => {
      const idx = activeWorkers.indexOf(wp);
      if (idx !== -1) activeWorkers.splice(idx, 1);
      reject(err);
    });
  }));

  // ── 7. 等待所有分段完成 ──
  try {
    await Promise.all(workerPromises);
  } catch (err) {
    killAll();
    console.error(`[render] ${ts()} ✗ 渲染中断: ${err.message}`);
    process.exit(1);
  }

  const captureSecs = ((Date.now() - orchStart) / 1000).toFixed(0);
  console.log(`[render] ${ts()} 所有分段截图完成 (${captureSecs}s)。`);

  // ── 8. ffmpeg 合并 ──
  if (!checkFfmpeg()) {
    console.error("[render] 未检测到 ffmpeg！PNG 帧已保留在", FRAME_DIR);
    process.exit(1);
  }

  console.log(`[render] ${ts()} ffmpeg 合并 (ProRes 4444 + Alpha)...`);
  execSync(
    `ffmpeg -framerate ${FPS} -i "${FRAME_DIR}/frame_%06d.png" ` +
      `-c:v prores_ks -profile:v 4444 -pix_fmt yuva444p10le -y "${OUTPUT}"`,
    { stdio: "inherit" }
  );

  // ── 9. 清理帧缓存 ──
  try { fs.rmSync(FRAME_DIR, { recursive: true }); } catch (_) {}
  console.log(`[render] ${ts()} 完成！→ ${OUTPUT}`);
}

// ═══════════════════════════════════════════════════════════
//  Worker（分段渲染进程）
// ═══════════════════════════════════════════════════════════

async function runWorker() {
  const PAGE_URL  = buildPageUrl(); // SERVER_PORT 已是本 Worker 的专属端口
  const indexPath = path.join(__dirname, "index.js");

  let serverProc = null;
  let browser    = null;

  try {
    // ── 1. 启动专属服务器 ──
    console.log(`[render] ${ts()} [分段 ${SEG_INDEX}] 启动服务器 (端口 ${SERVER_PORT})...`);
    serverProc = spawn(process.execPath, [indexPath, `--port=${SERVER_PORT}`], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
    });

    await new Promise((resolve, reject) => {
      let ready = false;
      const onData = (d) => {
        if (!ready && d.toString().includes("本地服务器已启动")) {
          ready = true;
          resolve();
        }
      };
      serverProc.stdout.on("data", onData);
      serverProc.stderr.on("data", onData);
      serverProc.on("error", reject);
      serverProc.on("exit", (code) => {
        if (!ready) reject(new Error(`服务器意外退出 (exit ${code})`));
      });
      setTimeout(() => {
        if (!ready) reject(new Error("服务器启动超时 (10s)"));
      }, 10000);
    });

    // ── 2. 启动无头浏览器 ──
    console.log(`[render] ${ts()} 启动浏览器...`);
    browser = await puppeteer.launch({
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--default-background-color=0",
      ],
    });

    const page = await browser.newPage();
    await page.setViewport({ width: WIDTH, height: HEIGHT });
    page.on("pageerror", (err) => console.error(`[PAGE] ${ts()} ${err.message}`));

    // ── 3. 打开页面，等待 AMLL 就绪 ──
    console.log(`[render] ${ts()} 打开页面...`);
    await page.goto(PAGE_URL, { waitUntil: "networkidle0", timeout: 60000 });
    await page.waitForFunction(() => window.__amllReady === true, { timeout: 30000 });

    const lyricStartTime = await page.evaluate(() => window.__amllStartTime);
    console.log(`[render] ${ts()} AMLL 就绪。歌词起始 ${lyricStartTime}ms`);

    // ── 4. 暂停 auto-play ──
    await page.evaluate(() => window.__amllPauseAutoPlay());

    // ── 5. 预热弹簧：强制跳到本段起始帧的稳定位置 ──
    // 新 Worker 的 AMLL 弹簧从 auto-play 的冷启动位置出发，若直接渲染第一帧，
    // 弹簧未收敛会导致段头出现"从头快速滑到当前位置"的动画伪影。
    // __amllWarmup 通过 calcLayout(force=true) + 60×update(16) 消除此问题。
    const firstFrameTime = lyricStartTime + SEG_START_FRAME * MS_PER_FRAME;
    console.log(`[render] ${ts()} 预热弹簧 → ${firstFrameTime.toFixed(0)} ms...`);
    await page.evaluate((t) => window.__amllWarmup(t), firstFrameTime);

    // ── 6. 逐帧渲染（本段范围） ──
    const endFrame = SEG_START_FRAME + SEG_FRAME_COUNT - 1;
    console.log(
      `[render] ${ts()} 开始逐帧 ` +
      `(分段 ${SEG_INDEX}: 帧 ${SEG_START_FRAME}–${endFrame}, ` +
      `共 ${SEG_FRAME_COUNT} 帧)...`
    );

    const startWall     = Date.now();
    let   totalRenderMs = 0;
    let   totalShotMs   = 0;

    for (let localI = 0; localI < SEG_FRAME_COUNT; localI++) {
      const globalI    = SEG_START_FRAME + localI;
      const framePath  = path.join(FRAME_DIR, `frame_${String(globalI).padStart(6, "0")}.png`);
      // 用全局帧索引计算时间轴，确保段间时间连续无跳变
      const targetTime = lyricStartTime + globalI * MS_PER_FRAME;

      // 步骤 A: 渲染帧（跳转 + 弹簧 + 遮罩）
      const tRender = Date.now();
      try {
        await page.evaluate((t) => {
          window.__amllRenderFrame(t);
          return new Promise((r) => requestAnimationFrame(r));
        }, targetTime);
      } catch (err) {
        console.error(`[render] ${ts()} ✗ render frame ${globalI}: ${err.message}`);
        process.exitCode = 1;
        return; // finally 块负责清理
      }
      totalRenderMs += Date.now() - tRender;

      // 步骤 B: 截图
      const tShot = Date.now();
      try {
        await page.screenshot({ path: framePath, omitBackground: true, type: "png" });
      } catch (err) {
        console.error(`[render] ${ts()} ✗ screenshot frame ${globalI}: ${err.message}`);
        process.exitCode = 1;
        return;
      }
      totalShotMs += Date.now() - tShot;

      // 进度（每 50 帧，或最后一帧）— 1-based 计数确保完成时显示 100%
      const done = localI + 1;
      if (done % 50 === 0 || done === SEG_FRAME_COUNT) {
        const elapsed = (Date.now() - startWall) / 1000;
        const pct  = ((done / SEG_FRAME_COUNT) * 100).toFixed(1);
        const avgR = (totalRenderMs / done).toFixed(0);
        const avgS = (totalShotMs   / done).toFixed(0);
        const eta  = done > 0
          ? (elapsed / done) * (SEG_FRAME_COUNT - done)
          : 0;
        console.log(
          `[render] ${ts()} ${done}/${SEG_FRAME_COUNT} (${pct}%) | ` +
          `render ${avgR}ms | shot ${avgS}ms | ` +
          `elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
        );
      }
    }

    const elapsed = ((Date.now() - startWall) / 1000).toFixed(0);
    console.log(`[render] ${ts()} 分段 ${SEG_INDEX} 截图完成 (${elapsed}s)。`);

  } finally {
    // 无论成功还是失败，均关闭浏览器和服务器
    if (browser) {
      try { await browser.close(); } catch (_) {}
    }
    if (serverProc && !serverProc.killed) {
      try { serverProc.kill(); } catch (_) {}
    }
  }
}
