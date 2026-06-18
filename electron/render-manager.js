const { spawn, execSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const { DEFAULT_RENDER_ENCODER_ID, getRenderEncoderById, replaceOutputExtension } = require('./render-encoders');

let renderProcess = null;

// ─────────────────────────────────────────
// 聚合进度状态
// ─────────────────────────────────────────

const state = {
  phase: 'idle',          // idle | planning | rendering | concat | cleanup | done | error
  totalFrames: 0,
  currentFrames: 0,
  percent: 0,
  elapsed: 0,
  eta: 0,
  activeWorkers: 0,
  completedSegments: 0,
  totalSegments: 0,
  workers: {},            // workerId -> workerState
  segments: {},            // segmentIndex -> segmentState
  outputPath: '',
};

// 旧的纯文本 progress 正则（向后兼容单线程模式）
const legacyProgressRegex = /\[render\].*?(\d+)\/(\d+)\s*\((\d+\.?\d*)%\).*?elapsed\s+(\d+)s\s*\|\s*ETA\s+(\d+)s/;

function resetState() {
  state.phase = 'idle';
  state.totalFrames = 0;
  state.currentFrames = 0;
  state.percent = 0;
  state.elapsed = 0;
  state.eta = 0;
  state.activeWorkers = 0;
  state.completedSegments = 0;
  state.totalSegments = 0;
  state.workers = {};
  state.segments = {};
}

function aggregateProgress() {
  const totalFrames = state.totalFrames;
  if (totalFrames <= 0) return;

  let completedFrames = 0;
  const segKeys = Object.keys(state.segments);
  let doneSegs = 0;
  let activeWorkers = 0;

  for (const k of segKeys) {
    const seg = state.segments[k];
    const segFrames = seg.outputEndFrameExclusive - seg.outputStartFrame;

    if (seg.status === 'done' || seg.status === 'encoded') {
      completedFrames += segFrames;
      if (seg.status === 'done') doneSegs++;
    } else {
      // 进行中的段：用本段已截图帧数（localFrames）估算贡献
      const wid = String(seg.segmentIndex);
      const w = state.workers[wid];
      if (w && w.localFrames) {
        completedFrames += w.localFrames;
      }
      if (w && w.status === 'rendering') activeWorkers++;
    }
  }

  state.currentFrames = completedFrames;
  state.percent = parseFloat(((completedFrames / totalFrames) * 100).toFixed(1));
  state.activeWorkers = activeWorkers;
  state.completedSegments = doneSegs;
}

function sendProgress(eventSender) {
  aggregateProgress();
  eventSender('render:progress', {
    phase: state.phase,
    overall: {
      currentFrames: state.currentFrames,
      totalFrames: state.totalFrames,
      percent: state.percent,
      elapsed: state.elapsed,
      eta: state.eta,
      activeWorkers: state.activeWorkers,
      completedSegments: state.completedSegments,
      totalSegments: state.totalSegments,
    },
    workers: Object.values(state.workers),
    segments: Object.values(state.segments),
  });
}

function handleRenderEvent(evt, eventSender) {
  switch (evt.type) {
    case 'planning-done':
      state.totalSegments = evt.totalSegments;
      state.totalFrames = evt.totalGlobalFrames;
      state.phase = 'rendering';
      evt.segments.forEach(s => {
        state.segments[String(s.segmentIndex)] = {
          segmentIndex: s.segmentIndex,
          status: 'queued',
          outputStartFrame: s.outputStartFrame,
          outputEndFrameExclusive: s.outputEndFrameExclusive,
        };
      });
      sendProgress(eventSender);
      break;

    case 'segment-status':
      if (state.segments[String(evt.segmentIndex)]) {
        state.segments[String(evt.segmentIndex)].status = evt.status;
      }
      sendProgress(eventSender);
      break;

    case 'worker-progress': {
      const wid = String(evt.workerId);
      if (!state.workers[wid]) {
        state.workers[wid] = { workerId: evt.workerId, segmentIndex: evt.segmentIndex, status: 'rendering' };
      }
      // percent 为本段内进度（0-100），localFrames/localTotal 为本段帧计数
      state.workers[wid].percent = evt.percent;
      state.workers[wid].localFrames = evt.localFrames;
      state.workers[wid].localTotal = evt.localTotal;
      state.workers[wid].elapsed = evt.elapsed;
      state.workers[wid].eta = evt.eta;
      state.elapsed = evt.elapsed;
      state.eta = evt.eta;
      sendProgress(eventSender);
      break;
    }

    case 'encoding-segment': {
      const segIdx = String(evt.segmentIndex);
      if (state.segments[segIdx]) {
        state.segments[segIdx].status = 'encoding';
      }
      sendProgress(eventSender);
      break;
    }

    case 'encoding-segment-done': {
      const segIdx = String(evt.segmentIndex);
      if (state.segments[segIdx]) {
        state.segments[segIdx].status = 'encoded';
      }
      sendProgress(eventSender);
      break;
    }

    case 'segment-complete': {
      const segIdx = String(evt.segmentIndex);
      if (state.segments[segIdx]) {
        state.segments[segIdx].status = 'done';
        state.segments[segIdx].videoPath = evt.videoPath;
      }
      if (state.workers[String(evt.segmentIndex)]) {
        state.workers[String(evt.segmentIndex)].status = 'done';
      }
      sendProgress(eventSender);
      break;
    }

    case 'worker-complete': {
      const wid = String(evt.workerId);
      if (state.workers[wid]) state.workers[wid].status = 'done';
      break;
    }

    case 'phase':
      state.phase = evt.phase;
      sendProgress(eventSender);
      break;

    case 'orchestrator-complete':
      state.phase = 'done';
      state.percent = 100;
      sendProgress(eventSender);
      break;
  }
}

function startRender(params, eventSender) {
  return new Promise((resolve, reject) => {
    resetState();
    const encoder = getRenderEncoderById(params.encoder || DEFAULT_RENDER_ENCODER_ID);
    const normalizedOutputPath = replaceOutputExtension(params.outputPath || '', encoder.extension);
    state.outputPath = normalizedOutputPath;

    const renderPath = path.join(__dirname, '..', 'render.js');
    const args = [
      renderPath,
      `--mode=${params.parallel ? 'orchestrator' : 'single'}`,
      `--width=${params.width}`,
      `--height=${params.height}`,
      `--fps=${params.fps}`,
      `--output=${normalizedOutputPath}`,
      `--encoder=${encoder.id}`,
      `--ttml=${params.ttmlPath}`,
      `--visible-lines=${params.visibleLines}`,
      `--align-position=${params.alignPosition}`,
      `--server-port=${params.serverPort}`,
      `--server-host=${params.serverHost}`,
    ];

    if (params.parallel) {
      if (params.concurrency) args.push(`--concurrency=${params.concurrency}`);
      if (params.overlapMs)   args.push(`--overlap-ms=${params.overlapMs}`);
    }

    if (params.origFontFamily)  args.push(`--orig-font-family=${params.origFontFamily}`);
    if (params.transFontFamily) args.push(`--trans-font-family=${params.transFontFamily}`);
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

    renderProcess.stdout.on('data', (data) => {
      const text = data.toString();
      const lines = text.split('\n').filter(l => l.trim());
      for (const line of lines) {
        eventSender('render:log', { message: line.trim() });

        // 结构化事件
        if (line.startsWith('[render-event]')) {
          try {
            const evt = JSON.parse(line.replace('[render-event]', '').trim());
            handleRenderEvent(evt, eventSender);
          } catch (_) { /* ignore parse errors */ }
        }

        // 旧的 progress 日志（向后兼容 single 模式）
        const match = line.match(legacyProgressRegex);
        if (match && state.phase !== 'rendering') {
          // single 模式没有 orchestrator 的结构化事件，降级到旧格式
          eventSender('render:progress', {
            overall: {
              currentFrames: parseInt(match[1], 10),
              totalFrames: parseInt(match[2], 10),
              percent: parseFloat(match[3]),
              elapsed: parseInt(match[4], 10),
              eta: parseInt(match[5], 10),
              activeWorkers: 0,
              completedSegments: 0,
              totalSegments: 0,
            },
            workers: [],
            segments: [],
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
        state.phase = 'done';
        eventSender('render:complete', { outputPath: normalizedOutputPath });
        resolve({ success: true });
      } else {
        state.phase = 'error';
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

    // Clean up temp render job directories
    try {
      const tempBase = path.join(__dirname, '..', 'temp');
      if (fs.existsSync(tempBase)) {
        const dirs = fs.readdirSync(tempBase).filter(d => d.startsWith('render-job-'));
        for (const d of dirs) {
          try { fs.rmSync(path.join(tempBase, d), { recursive: true }); } catch (_) {}
        }
      }
    } catch (_) { /* ignore cleanup errors */ }

    // Legacy frames_cache cleanup
    const frameDir = path.join(__dirname, '..', 'frames_cache');
    try { if (fs.existsSync(frameDir)) fs.rmSync(frameDir, { recursive: true }); } catch (_) {}
  }
}

function isRendering() {
  return renderProcess !== null && !renderProcess.killed;
}

module.exports = { startRender, cancelRender, isRendering };
