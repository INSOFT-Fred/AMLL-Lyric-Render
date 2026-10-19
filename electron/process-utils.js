const { spawn } = require('child_process');

// Use Electron's bundled Node runtime in packaged apps as well as development.
function spawnNode(script, args = [], options = {}) {
  return spawn(process.execPath, [script, ...args], {
    ...options,
    windowsHide: true,
    detached: process.platform !== 'win32',
    env: {
      ...process.env,
      ...options.env,
      ...(process.versions.electron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
    },
  });
}

function terminateProcessTree(child, timeoutMs = 5000) {
  if (!child?.pid || child.exitCode !== null || child.signalCode !== null) return Promise.resolve();
  return new Promise((resolve, reject) => {
    let settled = false;
    let forceTimer;
    let deadline;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(forceTimer);
      clearTimeout(deadline);
      child.removeListener('close', onClose);
      error ? reject(error) : resolve();
    };
    const onClose = () => {
      if (process.platform !== 'win32') {
        try { process.kill(-child.pid, 'SIGKILL'); } catch (_) { /* The process group has already exited. */ }
      }
      finish();
    };
    child.once('close', onClose);
    const signalGroup = (signal) => {
      try { process.kill(-child.pid, signal); }
      catch (error) {
        if (error.code !== 'ESRCH') {
          try { child.kill(signal); } catch (killError) { finish(killError); }
        }
      }
    };
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/F', '/T', '/PID', String(child.pid)], {
        windowsHide: true,
        stdio: 'ignore',
      });
      killer.once('error', (error) => finish(error));
      killer.once('close', (code) => {
        if (code !== 0 && child.exitCode === null && child.signalCode === null) {
          try { child.kill('SIGKILL'); } catch (error) { finish(error); }
        }
      });
    } else {
      signalGroup('SIGTERM');
      forceTimer = setTimeout(() => signalGroup('SIGKILL'), timeoutMs);
    }
    // child.killed only means a signal was sent. Keep ownership until close.
    deadline = setTimeout(() => finish(new Error('Timed out waiting for child process to stop')), timeoutMs + 3000);
  });
}

module.exports = { spawnNode, terminateProcessTree };
