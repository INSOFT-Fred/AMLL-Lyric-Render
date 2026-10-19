"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const path = require("node:path");
const { parseArgs, createConfig, planSegments } = require("../render");

test("CLI 保留合法零值与负阴影偏移", () => {
  const config = createConfig(parseArgs(["--align-position=0", "--stroke-width=0", "--shadow-opacity=0",
    "--shadow-blur=0", "--shadow-offset-x=-5", "--shadow-offset-y=0", "--unsung-opacity=0"]));
  assert.equal(config.alignPosition, 0);
  assert.equal(config.stroke.width, 0);
  assert.deepEqual(config.shadow, { enabled: false, offsetX: -5, offsetY: 0, blur: 0, opacity: 0 });
  assert.equal(config.unsungOpacity, 0);
});

test("CLI 在启动浏览器前拒绝非法数值、编码器和模式", () => {
  for (const args of [{ width: "-1" }, { height: "0" }, { fps: "30oops" }, { fps: "Infinity" },
    { "align-position": "NaN" }, { "shadow-opacity": "2" }, { encoder: "missing" }]) {
    assert.throws(() => createConfig(args));
  }
  for (const args of [["--mode=bad"], ["--mode=orchestrator", "--concurrency=-1"], ["--mode=worker"]]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, "../render.js"), ...args], {
      encoding: "utf8", timeout: 10000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /致命错误/);
  }
});

test("并发超过帧数时不产生空片段，所有帧只分配一次", () => {
  for (const [total, concurrency] of [[3, 20], [101, 7], [1, 1]]) {
    const segments = planSegments(total, concurrency, 30, 0, 0, "/tmp/job");
    const frames = segments.flatMap((segment) => {
      assert.ok(segment.outputEndFrameExclusive > segment.outputStartFrame);
      assert.equal(segment.renderStartMs, segment.outputStartMs);
      return Array.from({ length: segment.outputEndFrameExclusive - segment.outputStartFrame }, (_, i) => segment.outputStartFrame + i);
    });
    assert.deepEqual(frames, Array.from({ length: total }, (_, i) => i));
  }
});
