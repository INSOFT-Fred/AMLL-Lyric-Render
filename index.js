/** Local resource server shared by the preview and offline renderer. */
"use strict";

const express = require("express");
const path = require("node:path");
const fs = require("node:fs/promises");
const { fileURLToPath } = require("node:url");

const DEFAULT_TTML = "./assets/test.ttml";
const FONT_MIME_TYPES = {
  ".otf": "font/otf", ".ttf": "font/ttf", ".ttc": "font/collection",
  ".otc": "font/collection", ".woff": "font/woff", ".woff2": "font/woff2",
};
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

function resolveLocalFilePath(inputPath, { root = __dirname, font = false } = {}) {
  const raw = String(inputPath || "").trim();
  if (!raw) throw new Error("文件路径不能为空");
  if (/^file:/i.test(raw)) return fileURLToPath(raw);
  if (path.isAbsolute(raw)) return raw;
  const normalized = raw.replace(/\\/g, "/");
  const base = font && !/^(?:assets\/|\.\.?\/)/.test(normalized)
    ? path.join(root, "assets") : root;
  return path.resolve(base, normalized);
}

function createApp({ root = __dirname, defaultTtml = DEFAULT_TTML } = {}) {
  const app = express();
  app.disable("x-powered-by");
  // These APIs accept local TTML/font paths; keep access local to this app.
  app.use((req, res, next) => {
    try {
      const host = new URL(`http://${req.headers.host}`);
      if (!LOOPBACK_HOSTS.has(host.hostname)) return res.sendStatus(403);
      if (req.headers.origin && req.headers.origin !== host.origin) return res.sendStatus(403);
      if (req.headers["sec-fetch-site"] === "cross-site") return res.sendStatus(403);
      next();
    } catch {
      res.sendStatus(400);
    }
  });

  app.get("/api/health", (_req, res) => res.json({ service: "amll-lyric-render" }));

  function localFileRoute({ font = false } = {}) {
    return async (req, res) => {
      const requested = req.query.path ?? (font ? "" : defaultTtml);
      if (typeof requested !== "string") return res.status(400).json({ error: "path 必须是单个文件路径" });
      let absolute;
      try {
        absolute = resolveLocalFilePath(requested, { root, font });
      } catch {
        return res.status(400).json({ error: "无效的本地文件路径" });
      }
      const ext = path.extname(absolute).toLowerCase();
      if (font ? !FONT_MIME_TYPES[ext] : ![".ttml", ".xml"].includes(ext)) {
        return res.status(400).json({ error: font ? "不支持的字体类型" : "歌词文件必须是 .ttml 或 .xml" });
      }
      try {
        if (!(await fs.stat(absolute)).isFile()) return res.sendStatus(404);
        res.type(font ? FONT_MIME_TYPES[ext] : "application/xml");
        res.setHeader("Cache-Control", "no-cache");
        res.sendFile(absolute, { dotfiles: "allow" }, (err) => {
          if (err && !res.headersSent) res.status(err.statusCode || 404).json({ error: "无法读取本地文件" });
        });
      } catch {
        res.status(404).json({ error: "无法读取本地文件" });
      }
    };
  }

  app.get("/api/ttml", localFileRoute());
  app.get("/api/font", localFileRoute({ font: true }));
  app.get(["/", "/index.html"], (_req, res) => res.sendFile(path.join(root, "index.html"), { dotfiles: "allow" }));
  for (const directory of ["node_modules", "shims", "assets"]) {
    app.use(`/${directory}`, express.static(path.join(root, directory), { index: false, dotfiles: "deny" }));
  }
  return app;
}

function startServer({ port = 3000, ...options } = {}) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("port 必须是 0～65535 的整数");
  return createApp(options).listen(port, "127.0.0.1");
}

if (require.main === module) {
  const args = Object.fromEntries(process.argv.slice(2).map((arg) => /^--([^=]+)=(.*)$/.exec(arg)).filter(Boolean).map((match) => [match[1], match[2]]));
  try {
    const server = startServer({ port: args.port === undefined ? 3000 : Number(args.port), defaultTtml: args.ttml || DEFAULT_TTML });
    server.on("listening", () => console.log(`[amll-render] 本地服务器已启动: http://localhost:${server.address().port}`));
    server.on("error", (err) => { console.error(`[amll-render] ${err.message}`); process.exitCode = 1; });
  } catch (err) {
    console.error(`[amll-render] ${err.message}`);
    process.exitCode = 1;
  }
}

module.exports = { createApp, startServer, resolveLocalFilePath };
