"use strict";

const fs = require("node:fs/promises");
const path = require("node:path");

// Package the Chromium executable configured for the installed Puppeteer.
// End users should not need Node, npm or a populated Puppeteer cache.
async function main() {
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("The current package target requires Windows x64.");
  const { default: puppeteer } = await import("puppeteer");
  const executable = await puppeteer.executablePath();
  if (path.basename(executable).toLowerCase() !== "chrome.exe") {
    throw new Error("Windows packaging requires chrome.exe; remove incompatible PUPPETEER_EXECUTABLE_PATH/browser overrides.");
  }
  try {
    await fs.access(executable);
  } catch {
    throw new Error("Chromium is missing. Run: npx puppeteer browsers install chrome");
  }
  const destination = path.join(__dirname, "..", "build", "chrome");
  await fs.mkdir(path.dirname(destination), { recursive: true });
  await fs.rm(destination, { recursive: true, force: true });
  await fs.cp(path.dirname(executable), destination, { recursive: true });
  await fs.access(path.join(destination, "chrome.exe"));
  console.log(`Bundled Chromium: ${executable}`);
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });
