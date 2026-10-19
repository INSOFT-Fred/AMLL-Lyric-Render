"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { once } = require("node:events");
const { pathToFileURL } = require("node:url");
const { startServer, resolveLocalFilePath } = require("../index");

test("local resource server serves only intended files and validates paths", async (t) => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), ".amll-server-test-"));
  await fs.mkdir(path.join(root, "assets"));
  await fs.writeFile(path.join(root, "index.html"), "<html>preview</html>");
  await fs.writeFile(path.join(root, "package.json"), "{}");
  await fs.writeFile(path.join(root, "assets", "test.ttml"), "<tt>lyrics</tt>");
  const font = path.join(root, "assets", "字体 #1.ttf");
  await fs.writeFile(font, "font-data");
  await fs.mkdir(path.join(root, ".private-inputs"));
  const hiddenFont = path.join(root, ".private-inputs", "font.ttf");
  const hiddenLyrics = path.join(root, ".private-inputs", "song.ttml");
  await fs.writeFile(hiddenFont, "hidden-font");
  await fs.writeFile(hiddenLyrics, "<tt>hidden lyrics</tt>");
  const server = startServer({ port: 0, root });
  await once(server, "listening");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(root, { recursive: true, force: true });
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.equal(server.address().address, "127.0.0.1");
  assert.deepEqual(await (await fetch(`${base}/api/health`)).json(), { service: "amll-lyric-render" });
  assert.match(await (await fetch(base)).text(), /preview/);
  assert.equal(await (await fetch(`${base}/api/ttml`)).text(), "<tt>lyrics</tt>");
  assert.equal(await (await fetch(`${base}/api/ttml?path=${encodeURIComponent(hiddenLyrics)}`)).text(), "<tt>hidden lyrics</tt>");
  assert.equal(await (await fetch(`${base}/api/font?path=${encodeURIComponent(hiddenFont)}`)).text(), "hidden-font");
  assert.equal((await fetch(`${base}/.private-inputs/song.ttml`)).status, 404);
  for (const input of ["字体 #1.ttf", font, pathToFileURL(font).href]) {
    const response = await fetch(`${base}/api/font?path=${encodeURIComponent(input)}`);
    assert.equal(response.status, 200);
    assert.equal(await response.text(), "font-data");
  }
  for (const url of ["/package.json", "/render.js", "/.git/config"]) {
    assert.equal((await fetch(base + url)).status, 404);
  }
  for (const url of ["/api/ttml?path=package.json", "/api/ttml?path=a&path=b", "/api/font?path=file://%", "/api/font?path[bad]=font.ttf"]) {
    assert.equal((await fetch(base + url)).status, 400);
  }
  assert.equal((await fetch(`${base}/api/ttml?path=missing.ttml`)).status, 404);
  assert.equal((await fetch(`${base}/api/ttml`, { headers: { origin: "https://example.com" } })).status, 403);
  assert.equal((await fetch(`${base}/api/ttml`, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  const hostStatus = await new Promise((resolve, reject) => {
    http.get(`${base}/api/health`, { headers: { Host: "example.com" } }, (res) => { res.resume(); resolve(res.statusCode); }).on("error", reject);
  });
  assert.equal(hostStatus, 403);
});

test("path handling preserves platform absolute paths and rejects malformed file URLs", () => {
  const absolute = path.join(os.tmpdir(), "amll-font.ttf");
  assert.equal(resolveLocalFilePath(pathToFileURL(absolute).href), absolute);
  assert.equal(resolveLocalFilePath(absolute, { font: true }), absolute);
  assert.throws(() => resolveLocalFilePath("file://%"));
  assert.throws(() => startServer({ port: NaN }));
  assert.throws(() => startServer({ port: -1 }));
});
