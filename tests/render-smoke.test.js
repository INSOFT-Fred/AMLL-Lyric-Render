"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn, spawnSync } = require("node:child_process");
const { startServer } = require("../index");
const http = require("node:http");

function stopTestChild(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === "win32") {
    const killer = spawn("taskkill", ["/F", "/T", "/PID", String(child.pid)], { stdio: "ignore", windowsHide: true });
    killer.once("error", () => child.kill("SIGKILL"));
  } else child.kill("SIGTERM");
}

// 使用真实 Chromium + ffmpeg，默认跳过；AMLL_RENDER_SMOKE=1 时主动验证渲染产物。
test("真实渲染：single/并行逐帧一致、间奏连续、四种编码保留 Alpha", {
  skip: process.env.AMLL_RENDER_SMOKE !== "1", timeout: 120000,
}, async (t) => {
  const activeChildren = new Set();
  const abort = () => { for (const child of activeChildren) stopTestChild(child); };
  t.signal.addEventListener("abort", abort, { once: true });
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amll-render-smoke-"));
  const server = startServer({ port: 0 });
  await new Promise((resolve) => server.once("listening", resolve));
  const port = server.address().port;
  const ttmlPath = path.join(root, "fixture.ttml");
  fs.writeFileSync(ttmlPath, `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div>
    <p itunes:key="L1" begin="0.25s" end="1.25s"><span begin="0.25s" end="1.25s">Alpha</span></p>
    <p itunes:key="L2" begin="7.25s" end="8.25s"><span begin="7.25s" end="8.25s">间奏之后</span></p>
  </div></body></tt>`);
  const frameHashes = [];
  try {
    for (const [mode, encoder, extension] of [
      ["single", "ffv1_alpha", "mkv"], ["orchestrator", "ffv1_alpha", "mkv"],
      ["single", "prores_4444", "mov"], ["single", "qtrle_alpha", "mov"], ["single", "vp9_alpha_webm", "webm"],
    ]) {
      const output = path.join(root, `${mode}-${encoder}.${extension}`);
      await new Promise((resolve, reject) => {
        let log = "";
        const child = spawn(process.execPath, [path.join(__dirname, "../render.js"), `--mode=${mode}`,
          `--encoder=${encoder}`, `--output=${output}`, `--ttml=${ttmlPath}`, `--server-port=${port}`,
          `--temp-root=${root}`, "--width=320", "--height=180", "--fps=8", "--concurrency=3"], { windowsHide: true });
        activeChildren.add(child);
        child.once("close", () => activeChildren.delete(child));
        child.stdout.on("data", (data) => { log += data; });
        child.stderr.on("data", (data) => { log += data; });
        child.once("error", reject);
        child.once("close", (code) => code === 0 ? resolve() : reject(new Error(log)));
      });
      const probe = spawnSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "json", output], { encoding: "utf8" });
      assert.equal(probe.status, 0, probe.stderr);
      assert.equal(JSON.parse(probe.stdout).streams[0].nb_read_frames, "90", `${mode}/${encoder}`);
      const alpha = spawnSync("ffmpeg", ["-v", "error", ...(encoder === "vp9_alpha_webm" ? ["-c:v", "libvpx-vp9"] : []),
        "-i", output, "-vf", "alphaextract", "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
      assert.equal(alpha.status, 0, alpha.stderr.toString());
      assert.ok(alpha.stdout.includes(0), `${encoder}: 缺少透明背景`);
      assert.ok(alpha.stdout.some((value) => value > 0), `${encoder}: 缺少非透明歌词`);
      if (encoder === "ffv1_alpha") {
        const hash = spawnSync("ffmpeg", ["-v", "error", "-i", output, "-f", "framemd5", "-"], { encoding: "utf8" });
        assert.equal(hash.status, 0, hash.stderr);
        frameHashes.push(hash.stdout.split("\n").filter((line) => line && !line.startsWith("#")).map((line) => line.split(",").pop().trim()));
      }
    }
    assert.deepEqual(frameHashes[0], frameHashes[1], "single 与并行逐帧画面不一致");
    assert.deepEqual(fs.readdirSync(root).sort(), ["fixture.ttml", "orchestrator-ffv1_alpha.mkv", "single-ffv1_alpha.mkv", "single-prores_4444.mov", "single-qtrle_alpha.mov", "single-vp9_alpha_webm.webm"].sort());
  } finally {
    abort();
    t.signal.removeEventListener("abort", abort);
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});


test("真实worker页面失败：中止其他worker、不组装、不覆盖旧成品并清空缓存", {
  skip: process.env.AMLL_RENDER_SMOKE !== "1", timeout: 30000,
}, async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "amll-render-failure-"));
  const server = http.createServer((req, res) => {
    if (req.url === "/api/health") res.end(JSON.stringify({ service: "amll-lyric-render" }));
    else { res.setHeader("Content-Type", "text/html"); res.end('<script>window.__amllError="fixture initialization failure"</script>'); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const output = path.join(root, "existing.mkv");
  fs.writeFileSync(output, "existing video");
  let child;
  const abort = () => child && stopTestChild(child);
  t.signal.addEventListener("abort", abort, { once: true });
  try {
    const result = await new Promise((resolve, reject) => {
      let log = "";
      child = spawn(process.execPath, [path.join(__dirname, "../render.js"), "--mode=orchestrator", "--encoder=ffv1_alpha",
        `--output=${output}`, `--temp-root=${root}`, `--server-port=${server.address().port}`,
        "--width=320", "--height=180", "--fps=1", "--concurrency=2"], { windowsHide: true });
      child.stdout.on("data", (data) => { log += data; });
      child.stderr.on("data", (data) => { log += data; });
      child.once("error", reject);
      child.once("close", (code) => resolve({ code, log }));
    });
    assert.equal(result.code, 1, result.log);
    assert.match(result.log, /fixture initialization failure/);
    assert.doesNotMatch(result.log, /assembling-progress|orchestrator-complete/);
    assert.equal(fs.readFileSync(output, "utf8"), "existing video");
    assert.deepEqual(fs.readdirSync(root), ["existing.mkv"]);
  } finally {
    abort();
    t.signal.removeEventListener("abort", abort);
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  }
});
