const { app, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { startServer, stopServer, getServerStatus, setServerEventSender } = require('./server-manager');
const { startRender, cancelRender, isRendering } = require('./render-manager');
const { getRenderEncoderById, replaceOutputExtension } = require('./render-encoders');

let systemInfoPromise = null;

function detectPhysicalCores() {
  if (process.platform !== 'win32') return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      '(Get-CimInstance -ClassName Win32_Processor | Measure-Object -Property NumberOfCores -Sum).Sum',
    ], { timeout: 10000, windowsHide: true }, (error, stdout) => {
      const cores = Number(String(stdout).trim());
      resolve(!error && Number.isInteger(cores) && cores > 0 ? cores : null);
    });
  });
}

function getOptions(options) {
  if (options == null) return {};
  if (typeof options !== 'object' || Array.isArray(options)) throw new Error('Dialog options must be an object');
  return options;
}

function getFilters(filters, fallback) {
  if (filters === undefined) return fallback;
  if (!Array.isArray(filters) || filters.length > 20 || !filters.every((filter) => (
    filter && typeof filter.name === 'string' && Array.isArray(filter.extensions)
    && filter.extensions.length > 0 && filter.extensions.every((ext) => typeof ext === 'string' && /^(\*|[a-zA-Z0-9]+)$/.test(ext))
  ))) throw new Error('Invalid file filters');
  return filters;
}

function getPath(value, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('Invalid file path');
  return path.resolve(__dirname, '..', value);
}

function stringOutputPath(value) {
  if (value === undefined) return 'output.mov';
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) throw new Error('Invalid output path');
  return value;
}

// Resolve the current window on every call: macOS can recreate it after close.
function registerIpcHandlers(windowOrGetter) {
  const getWindow = typeof windowOrGetter === 'function' ? windowOrGetter : () => windowOrGetter;
  const sendEvent = (channel, data) => {
    const window = getWindow();
    if (window && !window.isDestroyed() && !window.webContents.isDestroyed()) {
      window.webContents.send(channel, data);
    }
  };
  setServerEventSender((event) => sendEvent('server:event', event));
  const handle = (channel, callback) => ipcMain.handle(channel, (event, ...args) => {
    const window = getWindow();
    if (!window || window.isDestroyed() || event.sender !== window.webContents
      || event.senderFrame !== window.webContents.mainFrame) {
      throw new Error('IPC request is only allowed from the main application frame');
    }
    return callback(event, ...args);
  });

  handle('system:info', () => {
    if (!systemInfoPromise) {
      systemInfoPromise = detectPhysicalCores().then((physical) => {
        const logicalCores = Math.max(1, os.cpus().length);
        return {
          logicalCores,
          physicalCores: Math.min(logicalCores, physical || Math.max(1, Math.floor(logicalCores / 2))),
        };
      });
    }
    return systemInfoPromise;
  });
  handle('shell:showItemInFolder', (_event, targetPath) => {
    if (!targetPath) return false;
    shell.showItemInFolder(getPath(targetPath));
    return true;
  });
  handle('server:start', async (_event, options) => {
    try { return await startServer(getOptions(options).port ?? 3000); }
    catch (error) { return { success: false, error: error.message }; }
  });
  handle('server:stop', async () => {
    if (isRendering()) return { success: false, error: 'Cannot stop the server while a render is in progress' };
    try { return await stopServer(); }
    catch (error) { return { success: false, error: error.message }; }
  });
  handle('server:status', () => getServerStatus());
  handle('dialog:open', async (_event, input) => {
    const options = getOptions(input);
    const result = await dialog.showOpenDialog(getWindow(), {
      properties: ['openFile'],
      filters: getFilters(options.filters, [{ name: 'TTML Lyrics', extensions: ['ttml', 'xml'] }]),
      defaultPath: getPath(options.defaultPath, path.join(__dirname, '..', 'assets')),
    });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('dialog:save', async (_event, input) => {
    const options = getOptions(input);
    const encoder = getRenderEncoderById(options.encoder);
    const result = await dialog.showSaveDialog(getWindow(), {
      filters: getFilters(options.filters, [{ name: encoder.outputName, extensions: [encoder.extension] }]),
      defaultPath: replaceOutputExtension(
        app.isPackaged
          ? path.resolve(app.getPath('videos'), stringOutputPath(options.defaultPath))
          : getPath(options.defaultPath, path.join(__dirname, '..', 'output.mov')),
        encoder.extension,
      ),
    });
    return result.canceled ? null : result.filePath;
  });
  handle('render:start', async (_event, params) => {
    try {
      if (app.isPackaged && params && typeof params === 'object' && !Array.isArray(params)) {
        params = { ...params, outputPath: path.resolve(app.getPath('videos'), stringOutputPath(params.outputPath)) };
      }
      return await startRender(params, sendEvent);
    }
    catch (error) { return { success: false, error: error.message }; }
  });
  handle('render:cancel', async () => {
    try { return await cancelRender(); }
    catch (error) { return { success: false, error: error.message }; }
  });
  handle('window:minimize', () => getWindow().minimize());
  handle('window:maximize', () => {
    const window = getWindow();
    if (window.isMaximized()) window.unmaximize();
    else window.maximize();
  });
  handle('window:close', () => getWindow().close());
  handle('window:isMaximized', () => getWindow().isMaximized());
}

module.exports = { registerIpcHandlers };
