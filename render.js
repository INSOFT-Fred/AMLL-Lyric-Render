/**
 * AMLL Lyric Render — 渲染引擎
 *
 * 利用 Puppeteer + 无头 Chrome 打开 AMLL 歌词页面，逐帧截图并输出
 * ProRes 4444 视频（含透明通道）。
 *
 * 用法：
 *   node render.js [--flag=value ...]
 */

const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const http = require("http");
const https = require("https");
const { execSync, spawn } = require("child_process");

const args = {};
process.argv.slice(2).forEach((a) => {
  const m = a.match(/^--(\w[\w-]*)=(.+)$/);
  if (m) args[m[1]] = m[2];
});

const WIDTH = parseInt(args.width, 10) || 1920;
const HEIGHT = parseInt(args.height, 10) || 1080;
const FPS = parseInt(args.fps, 10) || 30;
const OUTPUT = args.output || "output.mov";
const TTML_PATH = args.ttml || "./assets/test.ttml";
const VISIBLE_LINES = parseInt(args["visible-lines"], 10) || 3;
const ORIG_FONT_SIZE = args["orig-font-size"] || "";
const TRANS_FONT_SIZE = args["trans-font-size"] || "";
const ORIG_FONT_WEIGHT = args["orig-font-weight"] || "";
const TRANS_FONT_WEIGHT = args["trans-font-weight"] || "";
const STROKE_ENABLED = args["stroke-enabled"] === "1";
const STROKE_COLOR = args["stroke-color"] || "#000000";
const STROKE_WIDTH = parseFloat(args["stroke-width"]) || 3;
const SHADOW_ENABLED = args["shadow-enabled"] === "1";
const SHADOW_OFFSET_X = parseFloat(args["shadow-offset-x"]) || 1;
const SHADOW_OFFSET_Y = parseFloat(args["shadow-offset-y"]) || 2;
const SHADOW_BLUR = parseFloat(args["shadow-blur"]) || 2;
const SHADOW_OPACITY = parseFloat(args["shadow-opacity"]) || 0.7;
const SERVER_PORT = parseInt(args["server-port"], 10) || 3000;
const SERVER_HOST = args["server-host"] || "http://localhost";
const SERVER_URL = `${SERVER_HOST}:${SERVER_PORT}`;

const FRAME_DIR = path.join(__dirname, "frames_cache");
const MS_PER_FRAME = 1000 / FPS;
const PREROLL_MS = 1000; // 首行入场动画预卷缓冲

function buildPageUrl() {
  const params = new URLSearchParams();
  params.set("visibleLines", String(VISIBLE_LINES));
  params.set("ttmlPath", TTML_PATH);
  if (ORIG_FONT_SIZE) params.set("origFontSize", ORIG_FONT_SIZE);
  if (TRANS_FONT_SIZE) params.set("transFontSize", TRANS_FONT_SIZE);
  if (ORIG_FONT_WEIGHT) params.set("origFontWeight", ORIG_FONT_WEIGHT);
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

function parseTTMLDuration(ttml) {
  const matches = [...ttml.matchAll(/end="(\d+):(\d+)\.(\d+)"/g)];
  if (matches.length === 0) return 0;
  const last = matches[matches.length - 1];
  const mm = parseInt(last[1], 10);
  const ss = parseInt(last[2], 10);
  const mmm = parseInt(last[3].padEnd(3, "0"), 10);
  return mm * 60000 + ss * 1000 + mmm + 2000;
}

function checkFfmpeg() {
  try {
    execSync("ffmpeg -version", { stdio: "pipe" });
    return true;
  } catch {
    return false;
  }
}

function ts() {
  return new Date().toISOString().slice(11, 19);
}

function fatal(err) {
  console.error(`[render] ${ts()} 致命错误:`, err);
  process.exit(1);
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

function startLocalServer() {
  return new Promise((resolve, reject) => {
    const indexPath = path.join(__dirname, "index.js");
    const proc = spawn(process.execPath, [indexPath, `--port=${SERVER_PORT}`, `--ttml=${TTML_PATH}`], {
      cwd: __dirname,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let ready = false;
    const onData = (data) => {
      if (!ready && data.toString().includes("本地服务器已启动")) {
        ready = true;
        resolve(proc);
      }
    };

    proc.stdout.on("data", onData);
    proc.stderr.on("data", onData);
    proc.on("error", (err) => {
      if (!ready) reject(err);
    });
    proc.on("exit", (code) => {
      if (!ready) reject(new Error(`服务器意外退出 (exit ${code})`));
    });
    setTimeout(() => {
      if (!ready) reject(new Error("服务器启动超时 (10s)"));
    }, 10000);
  });
}

async function main() {
  const pageUrl = buildPageUrl();
  const raw = fs.readFileSync(path.resolve(__dirname, TTML_PATH), "utf-8");
  const durationMs = parseTTMLDuration(raw);
  const preRollFrames = Math.round(PREROLL_MS / MS_PER_FRAME);
  const totalFrames = Math.ceil(durationMs / MS_PER_FRAME) + preRollFrames;

  console.log(`[render] ${ts()} ──────────────────────────────────────`);
  console.log(`[render] 分辨率      : ${WIDTH}x${HEIGHT}`);
  console.log(`[render] 帧率        : ${FPS} fps (${MS_PER_FRAME.toFixed(1)} ms/帧)`);
  console.log(`[render] 歌词文件    : ${TTML_PATH}`);
  console.log(`[render] 歌词时长    : ${(durationMs / 1000).toFixed(1)} s`);
  console.log(`[render] 总帧数      : ${totalFrames} (含 ${preRollFrames} 帧预卷)`);
  console.log(`[render] 可见行数    : ${VISIBLE_LINES}`);
  if (ORIG_FONT_SIZE) console.log(`[render] 原词字号    : ${ORIG_FONT_SIZE}`);
  if (TRANS_FONT_SIZE) console.log(`[render] 翻译字号    : ${TRANS_FONT_SIZE}`);
  if (ORIG_FONT_WEIGHT) console.log(`[render] 原词字重    : ${ORIG_FONT_WEIGHT}`);
  if (TRANS_FONT_WEIGHT) console.log(`[render] 翻译字重    : ${TRANS_FONT_WEIGHT}`);
  if (STROKE_ENABLED) console.log(`[render] 描边        : ${STROKE_WIDTH}px ${STROKE_COLOR}`);
  if (SHADOW_ENABLED) console.log(`[render] 阴影        : ${SHADOW_OFFSET_X}px ${SHADOW_OFFSET_Y}px ${SHADOW_BLUR}px ${SHADOW_OPACITY}`);
  console.log(`[render] 页面 URL    : ${pageUrl}`);
  console.log(`[render] 输出        : ${OUTPUT}`);
  console.log(`[render] ──────────────────────────────────────`);

  if (fs.existsSync(FRAME_DIR)) fs.rmSync(FRAME_DIR, { recursive: true });
  fs.mkdirSync(FRAME_DIR, { recursive: true });

  let browser = null;
  let serverProc = null;
  let ownsServer = false;

  try {
    if (await isServerReachable(SERVER_URL)) {
      console.log(`[render] ${ts()} 复用现有服务器 ${SERVER_URL}`);
    } else {
      console.log(`[render] ${ts()} 启动本地服务器 ${SERVER_URL}...`);
      serverProc = await startLocalServer();
      ownsServer = true;
    }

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

    console.log(`[render] ${ts()} 打开页面...`);
    await page.goto(pageUrl, { waitUntil: "networkidle0", timeout: 60000 });
    await page.waitForFunction(() => window.__amllReady === true, { timeout: 30000 });

    const lyricStartTime = await page.evaluate(() => window.__amllStartTime);
    console.log(`[render] ${ts()} AMLL 就绪。歌词起始 ${lyricStartTime}ms`);

    console.log(`[render] ${ts()} 暂停 auto-play...`);
    await page.evaluate(() => window.__amllPauseAutoPlay());

    console.log(`[render] ${ts()} 预热弹簧至预卷起始...`);
    await page.evaluate(async (t) => { await window.__amllWarmup(t); }, lyricStartTime - PREROLL_MS);

    console.log(`[render] ${ts()} 开始逐帧...`);
    const startWall = Date.now();
    let totalRenderMs = 0;
    let totalShotMs = 0;

    for (let i = 0; i < totalFrames; i++) {
      const done = i + 1;
      const framePath = path.join(FRAME_DIR, `frame_${String(i).padStart(6, "0")}.png`);
      const targetTime = lyricStartTime - PREROLL_MS + i * MS_PER_FRAME;

      const tRender = Date.now();
      await page.evaluate((t) => {
        window.__amllRenderFrame(t);
        return new Promise((r) => requestAnimationFrame(r));
      }, targetTime);
      totalRenderMs += Date.now() - tRender;

      const tShot = Date.now();
      await page.screenshot({ path: framePath, omitBackground: true, type: "png" });
      totalShotMs += Date.now() - tShot;

      if (done % 50 === 0 || done === totalFrames) {
        const elapsed = (Date.now() - startWall) / 1000;
        const pct = ((done / totalFrames) * 100).toFixed(1);
        const avgR = (totalRenderMs / done).toFixed(0);
        const avgS = (totalShotMs / done).toFixed(0);
        const eta = done > 0 ? (elapsed / done) * (totalFrames - done) : 0;
        console.log(
          `[render] ${ts()} ${done}/${totalFrames} (${pct}%) | ` +
            `render ${avgR}ms | shot ${avgS}ms | ` +
            `elapsed ${elapsed.toFixed(0)}s | ETA ${eta.toFixed(0)}s`
        );
      }
    }

    const captureSecs = ((Date.now() - startWall) / 1000).toFixed(0);
    console.log(`[render] ${ts()} 截图完成 (${captureSecs}s)。`);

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

    try {
      fs.rmSync(FRAME_DIR, { recursive: true });
    } catch (_) {}
    console.log(`[render] ${ts()} 完成！→ ${OUTPUT}`);
  } finally {
    if (browser) {
      try {
        await browser.close();
      } catch (_) {}
    }
    if (ownsServer && serverProc && !serverProc.killed) {
      try {
        serverProc.kill();
      } catch (_) {}
    }
  }
}

main().catch(fatal);
