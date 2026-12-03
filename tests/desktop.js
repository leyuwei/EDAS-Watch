'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, session, Notification, dialog, Tray } = require('electron');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'edas-watch-desktop-'));
app.setPath('appData', temporary);
app.once('quit', () => fs.rmSync(temporary, { recursive: true, force: true }));
process.argv.push('--background');
let signedIn = false;
let acceptance = false;
let posted = 0;
let requests = 0;
let forceRefreshes = 0;
let humanRequired = true;
const alerts = [];
const trayFrames = [];
let dashboard;
Notification.prototype.show = function () { alerts.push({ title: this.title, body: this.body }); };
dialog.showMessageBox = async options => { alerts.push({ title: options.message, body: options.detail }); };
const setTrayImage = Tray.prototype.setImage;
Tray.prototype.setImage = function (icon) {
  trayFrames.push(icon.toPNG().toString('base64'));
  return setTrayImage.call(this, icon);
};

const html = content => new Response(`<!doctype html><html><body><main>${content}</main></body></html>`,
  { headers: { 'content-type': 'text/html; charset=utf-8' } });
const table = () => html(`<table><tr><th>Conference</th><th>Paper title (details)</th><th>Status</th><th>Add and delete authors</th><th>Withdraw or unwithdraw</th></tr>
  <tr><td>Example Conference</td><td><a href="/showPaper.php?m=111">Reading Signals from Noisy Data</a></td><td>Active</td>
  <td>${acceptance ? '' : '+'}</td><td>${acceptance ? '' : '×'}</td></tr>
  <tr><td>Example Workshop</td><td><a href="/showPaper.php?m=222">An Empirical Study of Long Context</a></td><td>Rejected</td><td></td><td></td></tr>
  <tr><td>Example Conference</td><td><a href="/showPaper.php?m=333">Visual Models for Scientific Discovery</a></td>
  <td style="background:#d1e7dd">Active</td><td></td><td></td></tr></table>`);

app.whenReady().then(() => {
  session.fromPartition('persist:edas').protocol.handle('https', async request => {
    requests++;
    const { pathname } = new URL(request.url);
    if (pathname === '/listConferencesAuthor.php') {
      if (signedIn) return table();
      return html('<script>function redirect(v){location.href=v}redirect("https://edas.info/login.php",0)</script>');
    }
    if (pathname === '/editPaper.php') return html('<h2>Paper details</h2><label>Conference Keywords</label>');
    if (pathname === '/login.php' && request.method === 'POST') {
      const data = new URLSearchParams(await request.text());
      assert.equal(data.get('username'), 'demo@example.com');
      assert.equal(data.get('password'), 'fixture-pass');
      posted++;
      signedIn = true;
      return html('<script>location.href="/listConferencesAuthor.php"</script>');
    }
    if (pathname === '/login.php') {
      if (request.headers.get('cache-control')?.includes('no-cache') && request.headers.get('pragma') === 'no-cache') forceRefreshes++;
      return html(`<form method="post" action="/login.php" id="login-form">
        <input name="username" type="email" required><input name="password" type="password" required>
        ${humanRequired ? '<div class="cf-turnstile">Verification fixture</div>' : ''}
        <button name="logon">Log on</button></form>`);
    }
    return new Response('', { status: 404 });
  });
});
require('../src/main');

async function until(run, label) {
  for (let i = 0; i < 200; i++) {
    const result = await run();
    if (result) return result;
    await delay(100);
  }
  throw new Error('Timed out: ' + label);
}

const run = script => dashboard.webContents.executeJavaScript(script);
const get = () => run('window.watcher.get()');
const settled = predicate => until(async () => {
  const state = await get();
  return !state.busy && predicate(state) && state;
}, 'state');

app.whenReady().then(async () => {
  dashboard = await until(() => BrowserWindow.getAllWindows().find(window =>
    window.webContents.getURL().endsWith('/src/index.html')), 'dashboard');
  await settled(state => state.needsSetup);
  await until(() => run('document.getElementById("preferences").open'), 'first-run settings');
  assert.equal(requests, 0);
  app.emit('activate');
  if (process.platform === 'darwin') await until(() => app.dock.isVisible(), 'Dock icon');
  await run(`document.getElementById('select-language').value = 'en';
    document.getElementById('interval').value = '1';
    document.getElementById('email').value = 'demo@example.com';
    document.getElementById('password').value = 'fixture-pass';
    document.getElementById('form').requestSubmit();
  `);
  await settled(state => state.awaitingSignIn);
  await until(() => run('!document.getElementById("preferences").open'), 'closed settings');
  assert.equal(await run('document.getElementById("message").textContent'),
    'Credentials saved. Click EDAS sign-in to view and monitor your papers.');
  await until(() => run('document.activeElement.id === "login"'), 'focused sign-in button');
  assert.equal(await run('document.getElementById("refresh").disabled'), true);
  await run('window.watcher.refresh()');
  assert.equal(requests, 0);
  assert.equal(BrowserWindow.getAllWindows().length, 1);
  await run('document.getElementById("login").click()');
  const login = await until(() => BrowserWindow.getAllWindows().find(window =>
    window.isVisible() && window.webContents.getURL().endsWith('/src/login.html')), 'verification window');
  const edas = login.contentView.children[0].webContents;
  const toolbar = script => login.webContents.executeJavaScript(script);
  await until(() => toolbar('document.getElementById("reload").textContent === "Force refresh"'), 'Force refresh label');
  assert.equal(posted, 0);
  await toolbar('document.getElementById("reload").click()');
  await until(async () => forceRefreshes === 1 && await toolbar('!document.getElementById("reload").disabled'), 'force refresh request');
  assert.equal(posted, 0);
  assert.equal(await edas.executeJavaScript('document.querySelector("[name=username]").value'), 'demo@example.com');
  await edas.executeJavaScript('document.querySelector("[name=logon]").click()');
  const baseline = await settled(state => state.session === 'connected');
  assert.equal(posted, 1);
  assert.deepEqual(baseline.papers.map(paper => paper.status), ['pending', 'rejected', 'accepted']);
  assert.deepEqual(baseline.papers.map(paper => paper.reason), ['actionsPresent', 'listReject', 'listGreen']);
  assert.deepEqual(await run('Array.from(document.querySelectorAll("#rows .status"), node => node.textContent)'), ['Pending', 'Accepted', 'Rejected']);
  await run('document.getElementById("watch-111").click()');
  await until(() => run('document.getElementById("watch-hint").open'), 'first monitored paper hint');
  assert.equal(await run('getComputedStyle(document.getElementById("watch-111").closest("td")).backgroundColor'), 'rgb(255, 246, 215)');
  await run('document.getElementById("watch-hint-settings").click()');
  assert.equal(await run('document.activeElement.id'), 'interval');
  await run('document.getElementById("cancel").click()');
  assert.equal(await run('window.watcher.track("222", true)'), false);
  await run('window.watcher.track("222", false)');
  assert.equal(await run('document.getElementById("watch-222").closest("tr").classList.contains("watched")'), false);
  assert.equal((await get()).monitored[0], '111');
  assert.ok((await get()).next > Date.now());

  acceptance = true;
  await run('window.watcher.refresh()');
  const updated = await settled(state => state.last > baseline.last && state.papers[0].status === 'accepted');
  assert.equal(updated.papers[0].reason, 'detailKeywords');
  assert.equal(alerts.length, 1);
  await until(() => new Set(trayFrames).size === 2, 'tray flashes');

  signedIn = false;
  humanRequired = false;
  await run('window.watcher.refresh()');
  await settled(state => state.last > updated.last && state.session === 'connected');
  assert.equal(posted, 2);
  assert.equal(alerts.length, 2);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temporary, 'EDAS Watch/settings.json'))).monitorHintSeen, true);
  assert.equal(JSON.parse(fs.readFileSync(path.join(temporary, 'EDAS Watch/settings.json'))).decisions['111'], 'accepted');
  assert.equal(fs.readFileSync(path.join(temporary, 'EDAS Watch/settings.json'), 'utf8').includes('fixture-pass'), false);

  await run('document.getElementById("language").click()');
  await settled(state => state.language === 'zh');
  assert.equal(await run('document.querySelector(".wish").innerText.trim()'), '✦ 祝您论文全中');
  assert.equal(await run('document.querySelectorAll("#rows tr").length'), 3);
  dashboard.setContentSize(425, 435);
  await delay(200);
  assert.ok(await run('document.documentElement.scrollWidth <= window.innerWidth'));
  await run('document.getElementById("settings").click()');
  assert.ok(await run('document.getElementById("preferences").open'));
  assert.ok(await run('document.getElementById("startup").disabled'));
  await run('window.watcher.previewDecision("accepted")');
  await run('window.watcher.previewDecision("rejected")');
  assert.deepEqual(alerts.slice(2).map(alert => alert.title), ['论文状态更新 · 已接收', '论文状态更新 · 已拒稿']);
  assert.ok(alerts.slice(2).every(alert => alert.body.includes('示例论文（模拟）')));
  assert.deepEqual((await get()).papers, updated.papers);
  const screenshot = process.env.EDAS_TEST_SCREENSHOT;
  if (screenshot) fs.writeFileSync(screenshot, (await dashboard.webContents.capturePage()).toPNG());
  console.log('Desktop integration passed: first-run settings and explicit sign-in, Dock, verification and force refresh, tracking, tray flashing, reconnect, previews, localization and resize.');
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});
