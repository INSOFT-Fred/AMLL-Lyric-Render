const { spawn } = require('child_process');
const path = require('path');

let serverProcess = null;

function startServer(port = 3000) {
  return new Promise((resolve, reject) => {
    if (serverProcess && !serverProcess.killed) {
      resolve({ success: true, port, message: 'Already running' });
      return;
    }

    const indexPath = path.join(__dirname, '..', 'index.js');
    serverProcess = spawn('node', [indexPath, `--port=${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: path.join(__dirname, '..'),
    });

    let resolved = false;
    let startupOutput = '';

    const onData = (data) => {
      const text = data.toString();
      startupOutput += text;
      if (!resolved && startupOutput.includes('本地服务器已启动')) {
        resolved = true;
        resolve({ success: true, port });
      }
    };

    serverProcess.stdout.on('data', onData);
    serverProcess.stderr.on('data', onData);

    serverProcess.on('error', (err) => {
      if (!resolved) {
        resolved = true;
        reject(err);
      }
    });

    serverProcess.on('exit', (code) => {
      serverProcess = null;
      if (!resolved) {
        resolved = true;
        reject(new Error(`Server exited with code ${code}`));
      }
    });

    setTimeout(() => {
      if (!resolved) {
        resolved = true;
        reject(new Error('Server start timeout (10s)'));
      }
    }, 10000);
  });
}

function stopServer() {
  return new Promise((resolve) => {
    if (!serverProcess || serverProcess.killed) {
      serverProcess = null;
      resolve({ success: true });
      return;
    }
    serverProcess.on('exit', () => {
      serverProcess = null;
      resolve({ success: true });
    });
    serverProcess.kill('SIGTERM');
    setTimeout(() => {
      if (serverProcess && !serverProcess.killed) {
        serverProcess.kill('SIGKILL');
        serverProcess = null;
        resolve({ success: true });
      }
    }, 3000);
  });
}

function isRunning() {
  return serverProcess !== null && !serverProcess.killed;
}

module.exports = { startServer, stopServer, isRunning };
