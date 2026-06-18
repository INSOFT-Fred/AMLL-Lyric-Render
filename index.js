/**
 * AMLL Lyric Render — Express 服务器
 *
 * 提供：
 *   - 静态文件服务（根目录, node_modules, shims, assets）
 *   - /api/ttml?path=<相对路径>  返回 .ttml 歌词内容
 *
 * CLI 参数：
 *   --port=<port>     侦听端口，默认 3000
 *   --ttml=<path>     默认 TTML 路径（相对项目根），默认 assets/test.ttml
 *
 * 示例：
 *   node index.js --port=3000
 *   node index.js --port=3000 --ttml=./assets/my_song.ttml
 */

const express = require("express");
const path   = require("path");
const fs     = require("fs");

// ── CLI 参数 ──────────────────────────────────────────────
const args = {};
process.argv.slice(2).forEach((a) => {
  const m = a.match(/^--(\w+)=(.+)$/);
  if (m) args[m[1]] = m[2];
});

const PORT      = parseInt(args.port, 10) || 3000;
const DEFAULT_TTML = args.ttml || "./assets/test.ttml";
const FONT_EXTENSIONS = new Set([".otf", ".ttf", ".ttc", ".otc", ".woff", ".woff2"]);
const FONT_MIME_TYPES = {
  ".otf": "font/otf",
  ".ttf": "font/ttf",
  ".ttc": "font/collection",
  ".otc": "font/collection",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

function resolveLocalFilePath(inputPath) {
  const raw = String(inputPath || "").trim();
  if (!raw) return "";

  if (/^file:\/\//i.test(raw)) {
    return decodeURIComponent(new URL(raw).pathname).replace(/^\/([a-zA-Z]:\/)/, "$1");
  }

  const normalized = raw.replace(/\\/g, "/").replace(/^\/+/, "");
  if (normalized.startsWith("assets/") || normalized.startsWith("./") || normalized.startsWith("../")) {
    return path.resolve(__dirname, normalized);
  }
  if (path.isAbsolute(raw)) return raw;
  return path.resolve(__dirname, "assets", normalized);
}

// 编码：Windows 下 Git Bash 可能输出 GBK，用 console.log 无碍
const app = express();

// 静态文件
app.use(express.static(__dirname));
app.use("/node_modules", express.static(path.join(__dirname, "node_modules")));

// TTML API
app.get("/api/ttml", (req, res) => {
  const relPath = req.query.path || DEFAULT_TTML;
  const absPath = path.resolve(__dirname, relPath);
  try {
    const content = fs.readFileSync(absPath, "utf-8");
    res.type("application/xml").send(content);
  } catch (err) {
    res.status(404).json({ error: `无法读取 TTML 文件: ${absPath}`, detail: err.message });
  }
});

// Font API: dynamic @font-face in preview/render mode uses same-origin URLs.
app.get("/api/font", (req, res) => {
  const requestedPath = Array.isArray(req.query.path) ? req.query.path[0] : req.query.path;
  const absPath = resolveLocalFilePath(requestedPath);
  const ext = path.extname(absPath).toLowerCase();

  if (!FONT_EXTENSIONS.has(ext)) {
    res.status(400).json({ error: `Unsupported font type: ${ext || "(none)"}` });
    return;
  }

  fs.stat(absPath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.status(404).json({ error: `Unable to read font file: ${absPath}`, detail: err && err.message });
      return;
    }

    res.type(FONT_MIME_TYPES[ext] || "application/octet-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(absPath);
  });
});

app.listen(PORT, () => {
  console.log(`[amll-render] 本地服务器已启动: http://localhost:${PORT}`);
  console.log(`[amll-render] TTML API:        http://localhost:${PORT}/api/ttml`);
  console.log(`[amll-render] 默认 TTML:       ${DEFAULT_TTML}`);
});
