const { ipcMain, dialog } = require('electron');
const path = require('path');
const { startServer, stopServer, isRunning } = require('./server-manager');
const { startRender, cancelRender, isRendering } = require('./render-manager');
const { getRenderEncoderById, replaceOutputExtension } = require('./render-encoders');

function registerIpcHandlers(mainWindow) {
  // ── Server ──
  ipcMain.handle('server:start', async (_event, { port }) => {
    try {
      const result = await startServer(port || 3000);
      return result;
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('server:stop', async () => {
    try {
      const result = await stopServer();
      return result;
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('server:status', () => {
    return { running: isRunning(), port: 3000 };
  });

  // ── File Dialogs ──
  ipcMain.handle('dialog:open', async (_event, options) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      properties: ['openFile'],
      filters: options.filters || [{ name: 'TTML Lyrics', extensions: ['ttml'] }],
      defaultPath: options.defaultPath || path.join(__dirname, '..', 'assets'),
    });
    return result.canceled ? null : result.filePaths[0];
  });

  ipcMain.handle('dialog:save', async (_event, options) => {
    const encoder = getRenderEncoderById(options?.encoder);
    const defaultPath = replaceOutputExtension(
      options?.defaultPath || path.join(__dirname, '..', 'output.mov'),
      encoder.extension,
    );
    const result = await dialog.showSaveDialog(mainWindow, {
      filters: options.filters || [{ name: encoder.outputName, extensions: [encoder.extension] }],
      defaultPath,
    });
    return result.canceled ? null : result.filePath;
  });

  // ── Render ──
  ipcMain.handle('render:start', async (event, params) => {
    if (isRendering()) {
      return { success: false, error: 'A render is already in progress' };
    }
    try {
      const eventSender = (channel, data) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send(channel, data);
        }
      };
      const result = await startRender(params, eventSender);
      return result;
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  ipcMain.handle('render:cancel', async () => {
    cancelRender();
    return { success: true };
  });
}

module.exports = { registerIpcHandlers };
