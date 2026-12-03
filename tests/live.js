'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow } = require('electron');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'edas-watch-live-'));
app.setPath('appData', temporary);
app.once('quit', () => fs.rmSync(temporary, { recursive: true, force: true }));
require('../src/main');

async function waitFor(read, timeout = 60000) {
  const expires = Date.now() + timeout;
  while (Date.now() < expires) {
    const value = await read();
    if (value) return value;
    await delay(350);
  }
  throw new Error('Timed out waiting for EDAS Watch');
}

app.whenReady().then(async () => {
  const contents = await waitFor(() => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL().endsWith('/src/index.html'))?.webContents);
  console.log('Save your EDAS credentials in Settings, click EDAS sign-in on the home screen, then complete any human verification.');
  const state = await waitFor(async () => {
    const current = await contents.executeJavaScript('window.watcher.get()');
    return !current.busy && current.session === 'connected' && current.last && current;
  }, 600000);
  await contents.executeJavaScript('window.watcher.refresh()');
  const refreshed = await waitFor(async () => {
    const current = await contents.executeJavaScript('window.watcher.get()');
    return !current.busy && current.last > state.last && current.session === 'connected' && current;
  });
  const counts = {};
  for (const paper of refreshed.papers) counts[paper.reason] = (counts[paper.reason] || 0) + 1;
  console.log(JSON.stringify({ signedIn: true, refreshed: true, papers: refreshed.papers.length, evidenceCounts: counts }));
  // Keep the dashboard available so the person who signed in can inspect the results.
}).catch(error => {
  console.error(error.message);
  app.exit(1);
});
