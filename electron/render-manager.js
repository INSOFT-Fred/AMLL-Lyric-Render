const path = require('path');
const os = require('os');
const fs = require('fs');
const readline = require('readline');
const { spawnNode, terminateProcessTree } = require('./process-utils');
const { DEFAULT_RENDER_ENCODER_ID, RENDER_ENCODERS, getRenderEncoderById, replaceOutputExtension } = require('./render-encoders');

const ROOT = path.join(__dirname, '..');
const PHASES = new Set(['idle', 'planning', 'rendering', 'assembling', 'encoding', 'cleanup', 'done', 'error']);
let activeJob = null;
let state;

function resetState() {
  state = {
    phase: 'planning', totalFrames: 0, currentFrames: 0, percent: 0,
    elapsed: 0, eta: 0, activeWorkers: 0, completedSegments: 0, totalSegments: 0,
    workers: {}, segments: {}, encoding: null, assembling: null, startedAt: Date.now(),
  };
}

function finite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

function aggregateProgress() {
  const segments = Object.values(state.segments);
  if (state.totalFrames <= 0 || segments.length === 0) return;
  let frames = 0;
  let completed = 0;
  for (const segment of segments) {
    const count = Math.max(0, segment.outputEndFrameExclusive - segment.outputStartFrame);
    if (segment.status === 'done') {
      frames += count;
      completed++;
    } else {
      const worker = Object.values(state.workers).find((item) => item.segmentIndex === segment.segmentIndex);
      frames += Math.min(count, Math.max(0, worker?.localFrames || 0));
    }
  }
  state.currentFrames = Math.min(state.totalFrames, frames);
  state.percent = Number(((state.currentFrames / state.totalFrames) * 100).toFixed(1));
  state.completedSegments = completed;
  state.activeWorkers = Object.values(state.workers).filter((worker) => (
    ['warming', 'rendering'].includes(worker.status)
    && state.segments[String(worker.segmentIndex)]?.status !== 'done'
  )).length;
}

function sendProgress(send) {
  aggregateProgress();
  state.elapsed = Math.max(0, Math.floor((Date.now() - state.startedAt) / 1000));
  if (state.phase === 'rendering' && state.currentFrames > 0) {
    state.eta = Math.max(0, Math.round(state.elapsed / state.currentFrames * (state.totalFrames - state.currentFrames)));
  } else if (state.phase === 'done') state.eta = 0;
  send('render:progress', {
    phase: state.phase,
    overall: {
      currentFrames: state.currentFrames, totalFrames: state.totalFrames,
      percent: state.percent, elapsed: state.elapsed, eta: state.eta,
      activeWorkers: state.activeWorkers, completedSegments: state.completedSegments,
      totalSegments: state.totalSegments,
    },
    workers: Object.values(state.workers).map((worker) => ({ ...worker })),
    segments: Object.values(state.segments).map((segment) => ({ ...segment })),
    encoding: state.encoding, assembling: state.assembling,
  });
}

function handleRenderEvent(event, send) {
  if (!event || typeof event !== 'object') return;
  const segmentKey = String(event.segmentIndex);
  switch (event.type) {
    case 'planning-done':
      if (!Array.isArray(event.segments)) return;
      state.totalSegments = event.segments.length;
      state.totalFrames = finite(event.totalGlobalFrames);
      state.phase = 'rendering';
      for (const segment of event.segments) {
        state.segments[String(segment.segmentIndex)] = {
          segmentIndex: segment.segmentIndex, status: 'queued',
          outputStartFrame: finite(segment.outputStartFrame),
          outputEndFrameExclusive: finite(segment.outputEndFrameExclusive),
        };
      }
      break;
    case 'segment-status':
      if (state.segments[segmentKey]) state.segments[segmentKey].status = event.status;
      break;
    case 'worker-started':
    case 'worker-progress': {
      const workerId = event.workerId ?? event.segmentIndex;
      const key = String(workerId);
      const previous = state.workers[key];
      state.workers[key] = {
        workerId, segmentIndex: event.segmentIndex,
        status: event.type === 'worker-started' ? 'warming' : 'rendering',
        percent: Math.max(0, Math.min(100, finite(event.percent, previous?.percent))),
        localFrames: Math.max(0, finite(event.localFrames ?? event.currentFrames, previous?.localFrames)),
        localTotal: Math.max(0, finite(event.localTotal ?? event.totalFrames, previous?.localTotal)),
        elapsed: finite(event.elapsed), eta: finite(event.eta),
      };
      break;
    }
    case 'overall-progress':
      state.phase = 'rendering';
      state.totalFrames = Math.max(0, finite(event.totalFrames));
      state.currentFrames = Math.max(0, Math.min(state.totalFrames, finite(event.currentFrames)));
      state.percent = state.totalFrames > 0 ? Number((state.currentFrames / state.totalFrames * 100).toFixed(1)) : 0;
      break;
    case 'assembling-progress':
      state.phase = 'assembling';
      state.assembling = { current: finite(event.current), total: finite(event.total) };
      break;
    case 'encoding-progress':
      state.phase = 'encoding';
      state.encoding = {
        currentFrames: finite(event.currentFrames), totalFrames: finite(event.totalFrames),
        percent: Math.max(0, Math.min(100, finite(event.percent))), fps: finite(event.fps),
        speed: typeof event.speed === 'string' ? event.speed : '',
        elapsed: finite(event.elapsed), eta: finite(event.eta),
      };
      break;
    case 'segment-complete':
      if (state.segments[segmentKey]) {
        state.segments[segmentKey].status = 'done';
        state.segments[segmentKey].videoPath = event.videoPath;
      }
      for (const worker of Object.values(state.workers)) {
        if (worker.segmentIndex === event.segmentIndex) worker.status = 'done';
      }
      break;
    case 'worker-complete':
      if (state.workers[String(event.workerId)]) state.workers[String(event.workerId)].status = 'done';
      break;
    case 'phase':
      if (!PHASES.has(event.phase)) return;
      state.phase = event.phase;
      break;
    case 'orchestrator-complete':
      // Completion is authoritative only after the process closes successfully.
      return;
    default:
      return;
  }
  sendProgress(send);
}

function numberParam(input, name, fallback, min, max, integer = false) {
  const value = input[name] === undefined ? fallback : input[name];
  if (!Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Invalid render parameter: ${name}`);
  }
  return value;
}

function stringParam(value, name, fallback = '') {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || value.includes('\0') || value.length > 8192) {
    throw new Error(`Invalid render parameter: ${name}`);
  }
  return value;
}

function normalizeRenderParams(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Render parameters must be an object');
  const encoderId = input.encoder ?? DEFAULT_RENDER_ENCODER_ID;
  if (!RENDER_ENCODERS.some((encoder) => encoder.id === encoderId)) throw new Error('Unknown render encoder');
  const encoder = getRenderEncoderById(encoderId);
  const ttmlPath = path.resolve(ROOT, stringParam(input.ttmlPath, 'ttmlPath', './assets/test.ttml'));
  if (!['.ttml', '.xml'].includes(path.extname(ttmlPath).toLowerCase()) || !fs.existsSync(ttmlPath) || !fs.statSync(ttmlPath).isFile()) {
    throw new Error(`TTML file does not exist or has an invalid extension: ${ttmlPath}`);
  }
  const output = stringParam(input.outputPath, 'outputPath', './output.mov');
  if (!output.trim()) throw new Error('Output path is required');
  const outputPath = path.resolve(ROOT, replaceOutputExtension(output, encoder.extension));
  const serverHost = stringParam(input.serverHost, 'serverHost', 'http://localhost');
  let host;
  try { host = new URL(serverHost); } catch (_) { throw new Error('Invalid server host'); }
  if (!['http:', 'https:'].includes(host.protocol) || host.port || host.username || host.password
    || host.pathname !== '/' || host.search || host.hash) throw new Error('Server host must be an HTTP origin without a port');
  for (const key of ['parallel']) {
    if (input[key] !== undefined && typeof input[key] !== 'boolean') throw new Error(`Invalid render parameter: ${key}`);
  }
  const params = {
    encoder: encoder.id, ttmlPath, outputPath, serverHost: host.origin,
    parallel: input.parallel ?? false,
    width: numberParam(input, 'width', 1920, 16, 16384, true),
    height: numberParam(input, 'height', 1080, 16, 16384, true),
    fps: numberParam(input, 'fps', 30, 1, 240, true),
    visibleLines: numberParam(input, 'visibleLines', 1, 1, 10, true),
    alignPosition: numberParam(input, 'alignPosition', 0.5, 0, 1),
    serverPort: numberParam(input, 'serverPort', 3000, 1, 65535, true),
    concurrency: numberParam(input, 'concurrency', Math.min(256, Math.max(1, os.cpus().length)), 1, 256, true),
    overlapMs: numberParam(input, 'overlapMs', 5000, 0, 3600000),
    unsungOpacity: numberParam(input, 'unsungOpacity', 0.4, 0, 1),
    transOpacity: numberParam(input, 'transOpacity', 0.3, 0, 1),
    offsetX: numberParam(input, 'offsetX', 0, -16384, 16384),
    offsetY: numberParam(input, 'offsetY', 0, -16384, 16384),
  };
  for (const key of ['origFontFamily', 'transFontFamily', 'origFontSize', 'transFontSize', 'origFontWeight', 'transFontWeight', 'origLineHeight', 'transLineHeight']) {
    params[key] = stringParam(input[key], key);
  }
  for (const key of ['stroke', 'shadow']) {
    const settings = input[key];
    if (settings !== undefined && (!settings || typeof settings !== 'object' || Array.isArray(settings))) {
      throw new Error(`Invalid render parameter: ${key}`);
    }
    if (settings?.enabled !== undefined && typeof settings.enabled !== 'boolean') throw new Error(`Invalid render parameter: ${key}.enabled`);
  }
  if (input.stroke?.enabled) {
    const color = stringParam(input.stroke.color, 'stroke.color', '#000000');
    if (!/^#(?:[\da-f]{3}|[\da-f]{4}|[\da-f]{6}|[\da-f]{8})$/i.test(color)) throw new Error('Invalid stroke color');
    params.stroke = { enabled: true, color, width: numberParam(input.stroke, 'width', 3, 0, 100) };
  }
  if (input.shadow?.enabled) {
    params.shadow = {
      enabled: true,
      offsetX: numberParam(input.shadow, 'offsetX', 1, -1000, 1000),
      offsetY: numberParam(input.shadow, 'offsetY', 2, -1000, 1000),
      blur: numberParam(input.shadow, 'blur', 2, 0, 1000),
      opacity: numberParam(input.shadow, 'opacity', 0.7, 0, 1),
    };
  }
  return params;
}

function buildRenderArgs(params, tempRoot) {
  const args = [
    `--mode=${params.parallel ? 'orchestrator' : 'single'}`,
    `--width=${params.width}`, `--height=${params.height}`, `--fps=${params.fps}`,
    `--output=${params.outputPath}`, `--encoder=${params.encoder}`, `--ttml=${params.ttmlPath}`,
    `--visible-lines=${params.visibleLines}`, `--align-position=${params.alignPosition}`,
    `--server-port=${params.serverPort}`, `--server-host=${params.serverHost}`, `--temp-root=${tempRoot}`,
    `--unsung-opacity=${params.unsungOpacity}`, `--trans-opacity=${params.transOpacity}`,
    `--offset-x=${params.offsetX}`, `--offset-y=${params.offsetY}`,
  ];
  if (params.parallel) args.push(`--concurrency=${params.concurrency}`, `--overlap-ms=${params.overlapMs}`);
  for (const [name, flag] of [
    ['origFontFamily', 'orig-font-family'], ['transFontFamily', 'trans-font-family'],
    ['origFontSize', 'orig-font-size'], ['transFontSize', 'trans-font-size'],
    ['origFontWeight', 'orig-font-weight'], ['transFontWeight', 'trans-font-weight'],
    ['origLineHeight', 'orig-line-height'], ['transLineHeight', 'trans-line-height'],
  ]) if (params[name]) args.push(`--${flag}=${params[name]}`);
  if (params.stroke?.enabled) args.push('--stroke-enabled=1', `--stroke-color=${params.stroke.color}`, `--stroke-width=${params.stroke.width}`);
  if (params.shadow?.enabled) args.push('--shadow-enabled=1', `--shadow-offset-x=${params.shadow.offsetX}`, `--shadow-offset-y=${params.shadow.offsetY}`, `--shadow-blur=${params.shadow.blur}`, `--shadow-opacity=${params.shadow.opacity}`);
  return args;
}

function startRender(input, eventSender = () => {}) {
  if (activeJob) return Promise.resolve({ success: false, error: 'A render is already in progress' });
  let params;
  try { params = normalizeRenderParams(input); }
  catch (error) { return Promise.resolve({ success: false, error: error.message }); }
  resetState();
  const outputDirectory = path.dirname(params.outputPath);
  fs.mkdirSync(outputDirectory, { recursive: true });
  const tempRoot = fs.mkdtempSync(path.join(outputDirectory, '.amll-render-'));
  const job = { child: null, tempRoot, cancelled: false, cancellation: null, completion: null };
  activeJob = job;
  const send = (channel, data) => {
    try { eventSender(channel, data); } catch (_) { /* The renderer may have closed. */ }
  };
  job.completion = new Promise((resolve) => {
    let settled = false;
    let stderrTail = '';
    const finish = (code, signal, processError) => {
      if (settled) return;
      settled = true;
      // tempRoot is the unique directory created for this job. Never sweep
      // other render processes' caches when one job is cancelled.
      try { fs.rmSync(tempRoot, { recursive: true, force: true }); }
      catch (error) { send('render:log', { message: `Unable to clean render cache: ${error.message}` }); }
      if (activeJob === job) activeJob = null;
      if (job.cancelled) {
        resolve({ success: false, cancelled: true });
        return;
      }
      let error = processError?.message;
      if (!error && code !== 0) error = `Render process exited (${signal || code})${stderrTail.trim() ? `: ${stderrTail.trim()}` : ''}`;
      if (!error) {
        try {
          const output = fs.statSync(params.outputPath);
          if (!output.isFile() || output.size === 0) error = 'Render completed without producing a video file';
        } catch (_) { error = 'Render completed without producing a video file'; }
      }
      if (error) {
        state.phase = 'error';
        for (const worker of Object.values(state.workers)) {
          if (worker.status !== 'done') worker.status = 'error';
        }
        state.activeWorkers = 0;
        sendProgress(send);
        send('render:error', { error });
        resolve({ success: false, code, error });
      } else {
        state.phase = 'done';
        state.currentFrames = state.totalFrames;
        state.percent = 100;
        for (const segment of Object.values(state.segments)) segment.status = 'done';
        for (const worker of Object.values(state.workers)) worker.status = 'done';
        state.activeWorkers = 0;
        if (state.encoding) state.encoding = { ...state.encoding, currentFrames: state.encoding.totalFrames, percent: 100, eta: 0 };
        sendProgress(send);
        send('render:complete', { outputPath: params.outputPath });
        resolve({ success: true, outputPath: params.outputPath });
      }
    };
    try {
      job.child = spawnNode(path.join(ROOT, 'render.js'), buildRenderArgs(params, tempRoot), {
        cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
      });
      const stdout = readline.createInterface({ input: job.child.stdout, crlfDelay: Infinity });
      const stderr = readline.createInterface({ input: job.child.stderr, crlfDelay: Infinity });
      stdout.on('line', (line) => {
        if (!line.trim() || job.cancelled) return;
        send('render:log', { message: line.trim() });
        if (line.startsWith('[render-event]')) {
          try { handleRenderEvent(JSON.parse(line.slice('[render-event]'.length).trim()), send); }
          catch (_) { /* Ignore malformed child output without losing subsequent lines. */ }
        }
      });
      stderr.on('line', (line) => {
        stderrTail = (stderrTail + '\n' + line).slice(-4096);
        if (!job.cancelled && line.trim()) send('render:log', { message: `[stderr] ${line.trim()}` });
      });
      job.child.once('error', (error) => {
        // Spawn failures have no running child to wait for. Other errors are
        // reported by close, after the streams and process are actually done.
        if (!job.child.pid) finish(null, null, error);
        else stderrTail = (stderrTail + '\n' + error.message).slice(-4096);
      });
      job.child.once('close', (code, signal) => finish(code, signal));
      sendProgress(send);
    } catch (error) { finish(null, null, error); }
  });
  return job.completion;
}

function cancelRender() {
  const job = activeJob;
  if (!job) return Promise.resolve({ success: true, cancelled: false });
  if (job.cancellation) return job.cancellation;
  job.cancelled = true;
  job.cancellation = (async () => {
    await terminateProcessTree(job.child);
    await job.completion;
    return { success: true, cancelled: true };
  })();
  return job.cancellation;
}

function isRendering() {
  return activeJob !== null;
}

module.exports = { startRender, cancelRender, isRendering, normalizeRenderParams };
