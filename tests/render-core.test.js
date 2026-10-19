"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { getTtmlTiming, buildPageUrl, isServerReachable, ensureRenderServer, stopRenderServer, checkFfmpeg, encodeImageSequence, getRenderEncoderById } = require("../render-core");

function ttml(lines) {
  return `<tt xmlns="http://www.w3.org/ns/ttml" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div>${lines}</div></body></tt>`;
}

test("TTML 复用页面解析器并保留重叠长行的最终结束时间", () => {
  const raw = ttml(`<p itunes:key='L1' begin='00:01' end='00:10'>long</p><p itunes:key='L2' begin='2s' end='3.5s'>short</p>`);
  assert.deepEqual(getTtmlTiming(raw), { lyricStartTime: 1000, lastEndMs: 10000 });
  assert.throws(() => getTtmlTiming(ttml("")), /没有歌词行/);
  assert.throws(() => getTtmlTiming("<tt><body>"));
});

test("页面 URL 安全编码路径并保留零值样式", () => {
  const url = new URL(buildPageUrl({ serverUrl: "http://localhost:3000", ttmlPath: "C:/歌词 & A.ttml", visibleLines: 1,
    alignPosition: 0, tailHoldMs: 0, unsungOpacity: 0, shadow: { enabled: true, offsetX: 0, offsetY: -1, blur: 0, opacity: 0 } }));
  assert.equal(url.searchParams.get("ttmlPath"), "C:/歌词 & A.ttml");
  assert.equal(url.searchParams.get("alignPosition"), "0");
  assert.equal(url.searchParams.get("tailHoldMs"), "0");
  assert.equal(url.searchParams.get("shadowOpacity"), "0");
});

test("健康检查拒绝占用端口的其他服务与错误响应", async () => {
  let status = 200;
  let body = { service: "other-app" };
  const server = http.createServer((req, res) => { assert.equal(req.url, "/api/health"); res.writeHead(status); res.end(JSON.stringify(body)); });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const url = `http://127.0.0.1:${server.address().port}`;
    assert.equal(await isServerReachable(url), false);
    body = { service: "amll-lyric-render" };
    assert.equal(await isServerReachable(url), true);
    status = 500;
    assert.equal(await isServerReachable(url), false);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});

test("编码失败保留旧成品并清理任务中间物", { skip: !checkFfmpeg() }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amll-render-test-"));
  try {
    const output = path.join(dir, "existing.mov");
    fs.writeFileSync(output, "existing video");
    await assert.rejects(encodeImageSequence({ fps: 30, inputPattern: path.join(dir, "missing_%06d.png"), output,
      encoder: getRenderEncoderById("prores_4444"), totalFrames: 1, tempRoot: dir }));
    assert.equal(fs.readFileSync(output, "utf8"), "existing video");
    assert.deepEqual(fs.readdirSync(dir), ["existing.mov"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});


test("私有服务器完成后等待退出，占用端口时明确失败", async () => {
  const probe = http.createServer();
  await new Promise((resolve) => probe.listen(0, "127.0.0.1", resolve));
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const config = { serverPort: port, serverUrl: `http://127.0.0.1:${port}`, ttmlPath: "./assets/test.ttml" };
  const proc = await ensureRenderServer(config);
  assert.ok(proc && proc.pid);
  assert.equal(await isServerReachable(config.serverUrl), true);
  await stopRenderServer(proc);
  assert.ok(proc.exitCode !== null || proc.signalCode !== null);
  assert.equal(await isServerReachable(config.serverUrl), false);

  const unrelated = http.createServer((_req, res) => res.end("unrelated"));
  await new Promise((resolve) => unrelated.listen(port, "127.0.0.1", resolve));
  try { await assert.rejects(ensureRenderServer(config), /服务器退出/); }
  finally { await new Promise((resolve) => unrelated.close(resolve)); }
});

test("编码取消不覆盖旧成品且移除编码临时目录", { skip: !checkFfmpeg() }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "amll-encode-cancel-"));
  try {
    const output = path.join(dir, "existing.mov");
    fs.writeFileSync(output, "existing video");
    const controller = new AbortController();
    const encoding = encodeImageSequence({ fps: 30, inputPattern: path.join(dir, "missing_%06d.png"), output,
      encoder: getRenderEncoderById("prores_4444"), totalFrames: 1, tempRoot: dir, signal: controller.signal });
    controller.abort(new Error("test cancelled"));
    await assert.rejects(encoding, /test cancelled/);
    assert.equal(fs.readFileSync(output, "utf8"), "existing video");
    assert.deepEqual(fs.readdirSync(dir), ["existing.mov"]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
