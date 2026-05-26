const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

let renderProcess = null;

function startRender(params, eventSender) {
  return new Promise((resolve, reject) => {
    const renderPath = path.join(__dirname, '..', 'render.js');
    const args = [
      renderPath,
      `--width=${params.width}`,
      `--height=${params.height}`,
      `--fps=${params.fps}`,
      `--output=${params.outputPath}`,
      `--ttml=${params.ttmlPath}`,
      `--visible-lines=${params.visibleLines}`,
      `--server-port=${params.serverPort}`,
      `--server-host=${params.serverHost}`,
    ];
    if (params.origFontSize)    args.push(`--orig-font-size=${params.origFontSize}`);
    if (params.transFontSize)   args.push(`--trans-font-size=${params.transFontSize}`);
    if (params.origFontWeight)  args.push(`--orig-font-weight=${params.origFontWeight}`);
    if (params.transFontWeight) args.push(`--trans-font-weight=${params.transFontWeight}`);

    // Stroke
    if (params.stroke && params.stroke.enabled) {
      args.push(`--stroke-enabled=1`);
      args.push(`--stroke-color=${params.stroke.color}`);
      args.push(`--stroke-width=${params.stroke.width}`);
    }

    // Shadow
    if (params.shadow && params.shadow.enabled) {
      args.push(`--shadow-enabled=1`);
      args.push(`--shadow-offset-x=${params.shadow.offsetX}`);
      args.push(`--shadow-offset-y=${params.shadow.offsetY}`);
      args.push(`--shadow-blur=${params.shadow.blur}`);
      args.push(`--shadow-opacity=${params.shadow.opacity}`);
    }

    renderProcess = spawn('node', args, {
      cwd: path.join(__dirname, '..'),
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const progressRegex = /\[render\].*?(\d+)\/(\d+)\s*\((\d+\.?\d*)%\).*?elapsed\s+(\d+)s\s*\|\s*ETA\s+(\d+)s/;

    renderProcess.stdout.on('data', (data) => {
      const text = data.toString();
      const lines = text.split('\n').filter(l => l.trim());
      for (const line of lines) {
        eventSender('render:log', { message: line.trim() });
        const match = line.match(progressRegex);
        if (match) {
          eventSender('render:progress', {
            current: parseInt(match[1], 10),
            total: parseInt(match[2], 10),
            percent: parseFloat(match[3]),
            elapsed: parseInt(match[4], 10),
            eta: parseInt(match[5], 10),
          });
        }
      }
    });

    renderProcess.stderr.on('data', (data) => {
      const text = data.toString();
      const lines = text.split('\n').filter(l => l.trim());
      for (const line of lines) {
        eventSender('render:log', { message: `[stderr] ${line.trim()}` });
      }
    });

    renderProcess.on('exit', (code) => {
      renderProcess = null;
      if (code === 0) {
        eventSender('render:complete', { outputPath: params.outputPath });
        resolve({ success: true });
      } else {
        eventSender('render:error', { error: `Process exited with code ${code}` });
        resolve({ success: false, code });
      }
    });

    renderProcess.on('error', (err) => {
      renderProcess = null;
      eventSender('render:error', { error: err.message });
      reject(err);
    });
  });
}

function cancelRender() {
  if (renderProcess && !renderProcess.killed) {
    // Windows: taskkill /F /T 可杀死整棵进程树（Orchestrator + 所有 Worker + 服务器）
    if (process.platform === 'win32') {
      try {
        execSync(`taskkill /F /T /PID ${renderProcess.pid}`, { stdio: 'ignore' });
      } catch (_) { /* ignore */ }
    } else {
      renderProcess.kill('SIGTERM');
      setTimeout(() => {
        if (renderProcess && !renderProcess.killed) {
          renderProcess.kill('SIGKILL');
        }
      }, 5000);
    }

    // Clean up frames cache
    const frameDir = path.join(__dirname, '..', 'frames_cache');
    try {
      if (fs.existsSync(frameDir)) {
        fs.rmSync(frameDir, { recursive: true });
      }
    } catch (_) { /* ignore cleanup errors */ }
  }
}

function isRendering() {
  return renderProcess !== null && !renderProcess.killed;
}

module.exports = { startRender, cancelRender, isRendering };
