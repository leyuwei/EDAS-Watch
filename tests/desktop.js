'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { app, BrowserWindow, session, Notification, dialog, Tray, shell } = require('electron');

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'edas-watch-desktop-'));
app.setPath('appData', temporary);
app.once('quit', () => fs.rmSync(temporary, { recursive: true, force: true }));
process.argv.push('--background');
let signedIn = false;
let acceptance = false;
let scheduledTick;
let hourlyTick;
let hourlySchedules = 0;
let posted = 0;
let requests = 0;
let forceRefreshes = 0;
let humanRequired = true;
const alerts = [];
const trayFrames = [];
const details = [];
const external = [];
let dashboard;
const nativeTimeout = global.setTimeout;
global.setTimeout = (callback, milliseconds, ...args) => {
  if (milliseconds === 60000) scheduledTick = callback;
  if (milliseconds === 3600000) {
    hourlyTick = callback;
    hourlySchedules++;
  }
  return nativeTimeout(callback, milliseconds, ...args);
};
Notification.prototype.show = function () { alerts.push({ title: this.title, body: this.body }); };
dialog.showMessageBox = async options => { alerts.push({ title: options.message, body: options.detail }); };
Tray.prototype.displayBalloon = function (options) { alerts.push({ title: options.title, body: options.content }); };
shell.openExternal = async url => { external.push(url); };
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
  <tr><td>Example Workshop</td><td><a href="/showPaper.php?m=222">An Empirical Study of Long Context</a></td><td>${acceptance ? 'Active' : 'Rejected'}</td><td></td><td></td></tr>
  <tr><td>Example Conference</td><td><a href="/showPaper.php?m=333">Visual Models for Scientific Discovery</a></td>
  <td style="background:#d1e7dd">Active</td><td></td><td></td></tr></table>`);

app.whenReady().then(() => {
  session.fromPartition('persist:edas').protocol.handle('https', async request => {
    requests++;
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === '/listConferencesAuthor.php') {
      if (signedIn) return table();
      return html('<script>function redirect(v){location.href=v}redirect("https://edas.info/login.php",0)</script>');
    }
    if (pathname === '/editPaper.php') {
      details.push(searchParams.get('m'));
      return html('<h2>Paper details</h2><label>Conference Keywords</label>');
    }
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
  assert.equal(await run('document.querySelector("#watch-111 .radar-icon").parentElement.tagName'), 'BUTTON');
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
  assert.equal(await run('document.getElementById("watch-111").getAttribute("aria-pressed")'), 'true');
  await run('document.getElementById("open-111").click()');
  await until(() => external.length === 1, 'default browser link');
  assert.deepEqual(external, ['https://edas.info/showPaper.php?m=111']);
  await run('window.watcher.openPaper("http://example.com/")');
  assert.equal(external.length, 1);

  acceptance = true;
  const nextCheck = (await get()).next;
  await run('document.getElementById("refresh-111").click()');
  const updated = await settled(state => state.papers[0].status === 'accepted');
  assert.equal(updated.papers[0].reason, 'detailKeywords');
  assert.deepEqual(updated.papers.slice(1), baseline.papers.slice(1));
  assert.deepEqual(details, ['111']);
  assert.equal(updated.next, nextCheck);
  assert.equal(updated.last, baseline.last);
  assert.equal(alerts.length, 1);
  await until(() => new Set(trayFrames).size === 2, 'tray flashes');
  await run('document.getElementById("activity").click()');
  assert.match(await run('document.getElementById("activity-list").innerText'), /Paper #111 checked · Accepted/);
  const screenshot = process.env.EDAS_TEST_SCREENSHOT;
  if (screenshot) {
    await delay(150);
    fs.writeFileSync(screenshot + '-log.png', (await dashboard.webContents.capturePage()).toPNG());
  }
  await run('document.getElementById("close-activity").click()');
  if (screenshot) {
    await delay(150);
    fs.writeFileSync(screenshot + '-list.png', (await dashboard.webContents.capturePage()).toPNG());
  }
  const logged = JSON.parse(fs.readFileSync(path.join(temporary, 'EDAS Watch/activity.json')));
  assert.ok(logged.some(entry => entry.event === 'logPaperDone' && entry.values.id === '111'));
  assert.ok(!JSON.stringify(logged).includes('fixture-pass'));

  await scheduledTick();
  const scheduled = await settled(state => state.last > updated.last);
  assert.ok(scheduled.activity.some(entry => entry.event === 'logScheduled'));
  assert.equal(scheduled.papers.find(paper => paper.id === '222')?.status, 'unknown',
    JSON.stringify({ papers: scheduled.papers.map(({ id, status, reason }) => ({ id, status, reason })), monitored: scheduled.monitored, details }));
  assert.deepEqual(details, ['111', '111']);

  signedIn = false;
  humanRequired = false;
  await run('window.watcher.refresh()');
  const reconnected = await settled(state => state.last > scheduled.last && state.session === 'connected');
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
  assert.deepEqual((await get()).papers, reconnected.papers);
  await run('document.getElementById("cancel").click()');
  assert.equal(hourlySchedules, 1);
  hourlyTick();
  await until(() => alerts.length === 5, 'hourly notification');
  assert.match(alerts[4].body, /1 篇论文的监控仍在继续/);
  assert.ok((await get()).activity.some(entry => entry.event === 'heartbeatWatching'));
  assert.equal(hourlySchedules, 2);
  await run('window.watcher.track("111", false)');
  hourlyTick();
  await until(() => alerts.length === 6, 'idle hourly notification');
  assert.match(alerts[5].body, /目前没有监控论文/);
  console.log('Desktop integration passed: sign-in, verification, radar toggle, row-only refresh and EDAS link, logs, scheduled checks, reconnect, previews, hourly reports and resize.');
  app.quit();
}).catch(error => {
  console.error(error);
  app.exit(1);
});
