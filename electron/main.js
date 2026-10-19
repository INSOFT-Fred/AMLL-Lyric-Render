const { app, BrowserWindow } = require('electron');
const path = require('path');
const { registerIpcHandlers } = require('./ipc-handlers');
const { startServer, stopServer } = require('./server-manager');
const { cancelRender } = require('./render-manager');

let mainWindow = null;
let shuttingDown = false;
let allowQuit = false;

if (app.isPackaged && process.platform === 'win32') {
  process.env.PUPPETEER_EXECUTABLE_PATH = path.join(process.resourcesPath, 'chrome', 'chrome.exe');
}

function isPreviewUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      && !url.username && !url.password;
  } catch (_) { return false; }
}

function createWindow() {
  const window = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    frame: false,
    titleBarStyle: 'hidden',
    backgroundColor: '#0a0a0a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true,
    },
  });
  mainWindow = window;
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event, preferences, params) => {
    if (!isPreviewUrl(params.src)) {
      event.preventDefault();
      return;
    }
    delete preferences.preload;
    preferences.nodeIntegration = false;
    preferences.contextIsolation = true;
    preferences.sandbox = true;
  });
  window.webContents.on('did-attach-webview', (_event, contents) => {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    contents.on('will-navigate', (event, url) => {
      if (!isPreviewUrl(url)) event.preventDefault();
    });
  });

  const loaded = process.env.NODE_ENV === 'development'
    ? window.loadURL('http://localhost:5173')
    : window.loadFile(path.join(__dirname, '..', 'dist', 'renderer', 'index.html'));
  loaded.catch((error) => console.error('Unable to load application window:', error));
  window.on('closed', () => {
    if (mainWindow === window) mainWindow = null;
  });
}

app.whenReady().then(async () => {
  registerIpcHandlers(() => mainWindow);
  createWindow();
  try { await startServer(3000); }
  catch (error) { console.error('Unable to start preview server:', error); }
  app.on('activate', () => {
    if (!shuttingDown && BrowserWindow.getAllWindows().length === 0) createWindow();
  });
}).catch((error) => {
  console.error('Application startup failed:', error);
  app.quit();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

app.on('before-quit', (event) => {
  if (allowQuit) return;
  event.preventDefault();
  if (shuttingDown) return;
  shuttingDown = true;
  // Electron does not await an async before-quit listener on its own.
  Promise.allSettled([cancelRender(), stopServer()]).then((results) => {
    for (const result of results) {
      if (result.status === 'rejected') console.error('Unable to stop background process:', result.reason);
    }
    allowQuit = true;
    app.quit();
  });
});
