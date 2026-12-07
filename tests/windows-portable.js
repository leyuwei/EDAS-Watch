'use strict';

const assert = require('node:assert/strict');
const { spawn, spawnSync } = require('node:child_process');
const { createServer } = require('node:net');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { version } = require('../package.json');

async function freePort() {
  const server = createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

async function endpoint(port, process) {
  for (let i = 0; i < 120; i++) {
    if (process.exitCode !== null) throw Error('Portable process exited before the dashboard loaded');
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(1000) });
      const targets = await response.json();
      const dashboard = targets.find(target => target.url === 'edas-watch://app/src/index.html');
      if (dashboard) return dashboard.webSocketDebuggerUrl;
    } catch { /* Chromium or the portable launcher is still starting. */ }
    await delay(250);
  }
  throw Error('Portable dashboard did not open');
}

async function smoke() {
  const port = await freePort();
  const packagePath = path.resolve('dist/windows', `EDAS-Watch-${version}-Windows-x64.exe`);
  const child = spawn(packagePath, [`--remote-debugging-port=${port}`], { stdio: 'ignore' });
  child.on('error', error => console.error(error.message));
  let socket;
  let sequence = 0;
  try {
    socket = new WebSocket(await endpoint(port, child));
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', reject, { once: true });
    });
    function run(expression) {
      const id = ++sequence;
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          socket.removeEventListener('message', onMessage);
          reject(Error('Dashboard did not respond to the packaged smoke test'));
        }, 5000);
        function onMessage(event) {
          const reply = JSON.parse(event.data);
          if (reply.id !== id) return;
          clearTimeout(timeout);
          socket.removeEventListener('message', onMessage);
          if (reply.error || reply.result.exceptionDetails) reject(Error('Dashboard script failed'));
          else resolve(reply.result.result.value);
        }
        socket.addEventListener('message', onMessage);
        socket.send(JSON.stringify({ id, method: 'Runtime.evaluate', params: { expression, returnByValue: true } }));
      });
    }
    for (let i = 0; i < 30; i++) {
      if (await run('document.getElementById("boot-status").hidden')) break;
      await delay(200);
    }
    assert.ok(await run('document.getElementById("heading").textContent.trim().length > 0'));
    assert.ok(await run('document.getElementById("preferences").open'));
    await run('document.getElementById("cancel").click(); document.getElementById("settings").click();');
    assert.ok(await run('document.getElementById("preferences").open'));
    console.log('Packaged Windows x64 executable rendered text and responded to Settings buttons.');
  } finally {
    socket?.close();
    if (child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore' });
  }
}

smoke().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
