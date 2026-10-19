const path = require('path');
const http = require('http');
const { spawnNode, terminateProcessTree } = require('./process-utils');

let server = null;
let starting = null;
let stopping = null;
let eventSender = () => {};

function setServerEventSender(sender) {
  eventSender = sender;
}

function validatePort(port = 3000) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Server port must be an integer between 1 and 65535');
  }
  return port;
}

function checkServerHealth(port) {
  return new Promise((resolve) => {
    let request;
    let settled = false;
    const finish = (healthy) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve(healthy);
    };
    // A stream of incomplete response chunks must not postpone startup forever.
    const deadline = setTimeout(() => { request?.destroy(); finish(false); }, 800);
    const req = http.get({ hostname: '127.0.0.1', port, path: '/api/health', timeout: 800 }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
        if (body.length > 4096) { req.destroy(); finish(false); }
      });
      res.on('error', () => finish(false));
      res.on('aborted', () => finish(false));
      res.on('end', () => {
        try { finish(res.statusCode === 200 && JSON.parse(body).service === 'amll-lyric-render'); }
        catch (_) { finish(false); }
      });
    });
    request = req;
    req.on('timeout', () => { req.destroy(); finish(false); });
    req.on('error', () => finish(false));
  });
}

function startServer(port = 3000) {
  try { validatePort(port); } catch (error) { return Promise.reject(error); }
  if (stopping) return stopping.then(() => startServer(port));
  if (starting) return starting;
  starting = (async () => {
    const previous = server;
    if (previous) {
      if (await checkServerHealth(previous.port)) {
        previous.ready = true;
        return { success: true, port: previous.port, message: 'Already running' };
      }
      if (previous.child) await terminateProcessTree(previous.child);
      if (server === previous) server = null;
    }
    if (await checkServerHealth(port)) {
      server = { port, ready: true, child: null };
      eventSender({ type: 'started', port });
      return { success: true, port, external: true };
    }
    const child = spawnNode(path.join(__dirname, '..', 'index.js'), [`--port=${port}`], {
      stdio: ['ignore', 'pipe', 'pipe'],
      cwd: path.join(__dirname, '..'),
    });
    const current = { port, ready: false, child };
    server = current;
    child.once('close', () => {
      if (server !== current) return;
      server = null;
      if (current.ready) eventSender({ type: 'stopped', port });
    });
    let startupOutput = '';
    const collectOutput = (data) => { startupOutput = (startupOutput + data.toString()).slice(-8192); };
    child.stdout.on('data', collectOutput);
    child.stderr.on('data', collectOutput);
    try {
      await new Promise((resolve, reject) => {
        let pollTimer;
        let finished = false;
        const timeout = setTimeout(() => finish(new Error('Server start timeout (10s)')), 10000);
        const finish = (error) => {
          if (finished) return;
          finished = true;
          clearTimeout(timeout);
          clearTimeout(pollTimer);
          child.removeListener('error', onError);
          child.removeListener('close', onClose);
          error ? reject(error) : resolve();
        };
        const onError = (error) => finish(error);
        const onClose = (code, signal) => finish(new Error(
          `Server exited (${signal || code})${startupOutput.trim() ? `: ${startupOutput.trim()}` : ''}`,
        ));
        child.once('error', onError);
        child.once('close', onClose);
        const poll = async () => {
          const healthy = await checkServerHealth(port);
          if (finished) return;
          if (healthy) finish();
          else if (child.exitCode === null && child.signalCode === null) pollTimer = setTimeout(poll, 100);
        };
        poll();
      });
      current.ready = true;
      eventSender({ type: 'started', port });
      return { success: true, port };
    } catch (error) {
      try { await terminateProcessTree(child); }
      catch (stopError) { error.message += `; unable to stop server: ${stopError.message}`; }
      if (server === current && (!child.pid || child.exitCode !== null || child.signalCode !== null)) server = null;
      eventSender({ type: 'error', port, error: error.message });
      throw error;
    }
  })().finally(() => { starting = null; });
  return starting;
}

function stopServer() {
  if (stopping) return stopping;
  stopping = (async () => {
    if (starting) await starting.catch(() => {});
    const current = server;
    if (!current) return { success: true };
    if (!current.child) return { success: false, error: 'Server is managed by another process', port: current.port };
    await terminateProcessTree(current.child);
    if (server === current) {
      server = null;
      eventSender({ type: 'stopped', port: current.port });
    }
    return { success: true };
  })().finally(() => { stopping = null; });
  return stopping;
}

function isRunning() {
  return Boolean(server?.ready);
}

async function getServerStatus() {
  const current = server;
  if (current && !starting) {
    const healthy = await checkServerHealth(current.port);
    if (server === current && current.ready !== healthy) {
      current.ready = healthy;
      eventSender({ type: healthy ? 'started' : 'stopped', port: current.port });
    }
  }
  return { running: isRunning(), port: server?.port ?? 3000 };
}

module.exports = { startServer, stopServer, isRunning, getServerStatus, setServerEventSender };
