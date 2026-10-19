const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const http = require('node:http');
const { EventEmitter, once } = require('node:events');
const { PassThrough } = require('node:stream');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');

function loadElectronModule(name, mocks = {}, globals = {}) {
  const filename = path.join(ROOT, 'electron', name);
  const nativeRequire = createRequire(filename);
  const module = { exports: {} };
  const context = {
    require: (id) => Object.hasOwn(mocks, id) ? mocks[id] : nativeRequire(id),
    module, exports: module.exports, __dirname: path.dirname(filename), __filename: filename,
    process, console, Buffer, URL, setTimeout, clearTimeout, ...globals,
  };
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), context, { filename });
  return module.exports;
}

function createChild() {
  const child = new EventEmitter();
  child.pid = 1234;
  child.exitCode = null;
  child.signalCode = null;
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.kill = () => { child.killed = true; return true; };
  child.close = (code = 0, signal = null) => {
    child.stdout.end();
    child.stderr.end();
    child.exitCode = code;
    child.signalCode = signal;
    child.emit('exit', code, signal);
    child.emit('close', code, signal);
  };
  return child;
}

function renderHarness(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'amll-electron-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const ttmlPath = path.join(directory, 'lyrics.ttml');
  fs.writeFileSync(ttmlPath, '<tt/>');
  const child = createChild();
  const events = [];
  let spawnArgs;
  const manager = loadElectronModule('render-manager.js', {
    './process-utils': {
      spawnNode: (...args) => { spawnArgs = args; return child; },
      terminateProcessTree: async () => child.close(null, 'SIGTERM'),
      ...overrides,
    },
  });
  const params = { ttmlPath, outputPath: path.join(directory, 'output.mov') };
  return { manager, child, params, directory, events, getSpawnArgs: () => spawnArgs, send: (channel, data) => events.push({ channel, data }) };
}

function progressLine(event) {
  return `[render-event] ${JSON.stringify(event)}\n`;
}

test('render validates parameters before spawning and preserves zero-valued settings', async (t) => {
  const harness = renderHarness(t);
  const { manager, params } = harness;
  for (const patch of [{ width: 0 }, { fps: NaN }, { encoder: 'unknown' }, { serverPort: 0 }, { parallel: 'false' }, { shadow: { enabled: true, opacity: 2 } }]) {
    const result = await manager.startRender({ ...params, ...patch });
    assert.equal(result.success, false);
    assert.match(result.error, /Invalid|Unknown/);
    assert.equal(manager.isRendering(), false);
  }
  assert.equal(harness.getSpawnArgs(), undefined);
  const normalized = manager.normalizeRenderParams({
    ...params, parallel: true, overlapMs: 0, unsungOpacity: 0, transOpacity: 0,
    shadow: { enabled: true, offsetX: 0, offsetY: 0, blur: 0, opacity: 0 },
  });
  assert.equal(normalized.overlapMs, 0);
  assert.equal(normalized.shadow.opacity, 0);
  assert.equal(normalized.encoder, 'qtrle_alpha');
});

test('render buffers split UTF-8/JSON lines, maps workers by segment, and waits for close', async (t) => {
  const harness = renderHarness(t);
  const { manager, params, child, events, send } = harness;
  const completion = manager.startRender(params, send);
  const tempRootArg = harness.getSpawnArgs()[1].find((arg) => arg.startsWith('--temp-root='));
  const tempRoot = tempRootArg.slice('--temp-root='.length);
  assert.equal(path.dirname(tempRoot), harness.directory);
  assert.equal(fs.existsSync(tempRoot), true);
  child.stdout.write(progressLine({ type: 'planning-done', totalGlobalFrames: 100, segments: [
    { segmentIndex: 0, outputStartFrame: 0, outputEndFrameExclusive: 40 },
    { segmentIndex: 1, outputStartFrame: 40, outputEndFrameExclusive: 100 },
  ] }));
  const line = Buffer.from('测试日志\n' + progressLine({ type: 'worker-progress', workerId: 'worker-A', segmentIndex: 1, currentFrames: 1000, totalFrames: 60, percent: 100, elapsed: 1, eta: 0 }));
  child.stdout.write(line.subarray(0, 2));
  child.stdout.write(line.subarray(2, 39));
  child.stdout.write(line.subarray(39));
  let progress = events.filter((event) => event.channel === 'render:progress').at(-1).data;
  assert.equal(progress.overall.currentFrames, 60);
  assert.equal(progress.overall.percent, 60);
  assert.equal(progress.overall.activeWorkers, 1);
  assert.equal(events.some((event) => event.channel === 'render:log' && event.data.message === '测试日志'), true);
  child.stdout.write(progressLine({ type: 'segment-complete', segmentIndex: 1 }));
  progress = events.filter((event) => event.channel === 'render:progress').at(-1).data;
  assert.equal(progress.overall.completedSegments, 1);
  assert.equal(progress.workers[0].status, 'done');
  assert.equal(progress.overall.activeWorkers, 0);
  fs.writeFileSync(params.outputPath, 'video');
  child.emit('exit', 0, null);
  assert.equal(manager.isRendering(), true);
  child.close();
  const result = await completion;
  assert.equal(result.success, true);
  assert.equal(result.outputPath, params.outputPath);
  assert.equal(manager.isRendering(), false);
  assert.equal(fs.existsSync(tempRoot), false);
  assert.equal(events.filter((event) => event.channel === 'render:complete').length, 1);
  const finalProgress = events.filter((event) => event.channel === 'render:progress').at(-1).data;
  assert.equal(finalProgress.overall.percent, 100);
  assert.equal(finalProgress.overall.activeWorkers, 0);
});

test('cancelling waits for the process and removes only its own cache without error events', async (t) => {
  let stop;
  const harness = renderHarness(t, { terminateProcessTree: () => new Promise((resolve) => { stop = resolve; }) });
  const { manager, params, child, events, send, directory } = harness;
  const unrelated = path.join(directory, '.amll-render-other-task');
  fs.mkdirSync(unrelated);
  fs.writeFileSync(path.join(unrelated, 'keep.txt'), 'keep');
  const completion = manager.startRender(params, send);
  const cancellation = manager.cancelRender();
  assert.equal(manager.isRendering(), true);
  assert.equal((await manager.startRender(params)).success, false);
  assert.equal(manager.cancelRender(), cancellation);
  child.close(null, 'SIGTERM');
  stop();
  assert.equal((await cancellation).cancelled, true);
  assert.equal((await completion).cancelled, true);
  assert.equal(fs.existsSync(path.join(unrelated, 'keep.txt')), true);
  assert.equal(events.some((event) => ['render:error', 'render:complete'].includes(event.channel)), false);
});

test('spawn failures and successful exit without a video are reported once', async (t) => {
  const missing = renderHarness(t);
  const completion = missing.manager.startRender(missing.params, missing.send);
  missing.child.close();
  assert.match((await completion).error, /without producing a video/);
  assert.equal(missing.events.filter((event) => event.channel === 'render:error').length, 1);
  const failed = renderHarness(t);
  const spawnCompletion = failed.manager.startRender(failed.params, failed.send);
  failed.child.pid = undefined;
  failed.child.emit('error', new Error('spawn ENOENT'));
  failed.child.close(-2);
  assert.match((await spawnCompletion).error, /ENOENT/);
  assert.equal(failed.manager.isRendering(), false);
  assert.equal(failed.events.filter((event) => event.channel === 'render:error').length, 1);
});

test('Electron child execution uses its bundled Node runtime and inherited browser path', () => {
  let call;
  const utils = loadElectronModule('process-utils.js', { child_process: { spawn: (...args) => { call = args; return {}; } } }, {
    process: { execPath: 'C:/App/app.exe', platform: 'win32', versions: { electron: '40.0.0' }, env: { PUPPETEER_EXECUTABLE_PATH: 'C:/App/chrome.exe' } },
  });
  utils.spawnNode('render.js', ['--mode=single'], { cwd: ROOT });
  assert.equal(call[0], 'C:/App/app.exe');
  assert.equal(call[2].env.ELECTRON_RUN_AS_NODE, '1');
  assert.equal(call[2].env.PUPPETEER_EXECUTABLE_PATH, 'C:/App/chrome.exe');
  assert.equal(call[2].windowsHide, true);
});

test('IPC rejects foreign frames, handles omitted dialog/server options, and follows the current window', async () => {
  const handlers = new Map();
  const windows = [0, 1].map(() => ({
    isDestroyed: () => false,
    webContents: { isDestroyed: () => false, mainFrame: {}, send: () => {} },
    minimize() { this.minimized = true; },
  }));
  let current = windows[0];
  let port;
  const ipc = loadElectronModule('ipc-handlers.js', {
    electron: {
      app: { isPackaged: false },
      ipcMain: { handle: (name, handler) => handlers.set(name, handler) },
      dialog: { showOpenDialog: async () => ({ canceled: true }), showSaveDialog: async () => ({ canceled: true }) },
      shell: { showItemInFolder() {} },
    },
    './server-manager': { startServer: async (value) => { port = value; return { success: true, port }; }, setServerEventSender() {}, getServerStatus() {}, stopServer() {} },
    './render-manager': { startRender() {}, cancelRender() {}, isRendering: () => false },
  });
  ipc.registerIpcHandlers(() => current);
  const event = () => ({ sender: current.webContents, senderFrame: current.webContents.mainFrame });
  assert.throws(() => handlers.get('system:info')({ sender: {}, senderFrame: {} }), /main application frame/);
  assert.throws(() => handlers.get('window:minimize')({ sender: current.webContents, senderFrame: {} }), /main application frame/);
  assert.equal(await handlers.get('dialog:open')(event()), null);
  assert.equal(await handlers.get('dialog:save')(event()), null);
  assert.equal((await handlers.get('server:start')(event())).success, true);
  assert.equal(port, 3000);
  current = windows[1];
  handlers.get('window:minimize')(event());
  assert.equal(current.minimized, true);
  assert.equal(windows[0].minimized, undefined);
  await assert.rejects(handlers.get('dialog:open')(event(), { filters: [{ name: 'Bad', extensions: ['../ttml'] }] }), /Invalid file filters/);
});

test('server manager reports the real port, deduplicates starts and awaits child shutdown', async (t) => {
  const probe = http.createServer();
  probe.listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise((resolve) => probe.close(resolve));
  const manager = loadElectronModule('server-manager.js');
  t.after(() => manager.stopServer());
  const first = manager.startServer(port);
  assert.equal(manager.startServer(port), first);
  assert.equal((await first).port, port);
  assert.equal((await manager.getServerStatus()).running, true);
  assert.equal((await manager.getServerStatus()).port, port);
  assert.equal((await manager.startServer(port + 1)).port, port);
  assert.equal((await manager.stopServer()).success, true);
  assert.equal(manager.isRunning(), false);
  await assert.rejects(manager.startServer(0), /Server port/);
});

test('server manager rejects unrelated listeners and does not terminate external project servers', async (t) => {
  let projectServer = false;
  const external = http.createServer((_request, response) => {
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify({ service: projectServer ? 'amll-lyric-render' : 'other-service' }));
  });
  external.listen(0, '127.0.0.1');
  await once(external, 'listening');
  t.after(() => new Promise((resolve) => external.close(resolve)));
  const manager = loadElectronModule('server-manager.js');
  const port = external.address().port;
  await assert.rejects(manager.startServer(port), /EADDRINUSE|Server exited/);
  assert.equal(manager.isRunning(), false);
  projectServer = true;
  assert.equal((await manager.startServer(port)).external, true);
  assert.equal((await manager.stopServer()).success, false);
  assert.equal((await manager.getServerStatus()).running, true);
  projectServer = false;
  assert.equal((await manager.getServerStatus()).running, false);
  projectServer = true;
  assert.equal((await manager.getServerStatus()).running, true);
  assert.equal((await manager.getServerStatus()).port, port);
});
