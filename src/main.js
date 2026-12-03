'use strict';

const { app, BrowserWindow, Menu, Tray, Notification, dialog, ipcMain, nativeImage, safeStorage, powerMonitor } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { pathToFileURL } = require('node:url');
const { LIST, createBrowser, edasURL } = require('./browser');
const { recordDecisions } = require('./edas');
const { translate } = require('./i18n');

const id = 'io.github.leyuwei.edaswatch';
const win = process.platform === 'win32';
const mac = process.platform === 'darwin';
const assets = path.join(__dirname, '../assets');
const index = path.join(__dirname, 'index.html');
const profile = path.join(app.getPath('appData'), 'EDAS Watch');
app.setPath('userData', profile);
app.setName('EDAS Watch');
if (win) app.setAppUserModelId(id);

const configPath = path.join(profile, 'settings.json');
const defaults = { language: 'zh', interval: 15, email: '', password: '', cookies: '', loginSeen: false, monitored: [], decisions: {}, monitorHintSeen: false };
let config = { ...defaults };
let dashboard;
let tray;
let trayIcons;
let trayFlash;
let browser;
let quitting = false;
let settingsBusy = false;
let timer;
let currentRefresh;
let reconnectAttempted = false;
let sessionWarned = false;
let restoreFailed = false;
let dialogs = Promise.resolve();
const notifications = new Set();
const state = { session: 'offline', message: 'ready', busy: false, papers: [], last: null, next: null };

const t = (key, values) => translate(config.language, key, values);
const needsSetup = () => !config.loginSeen && !(config.email && config.password);
function readConfig() {
  try {
    const stored = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    const valid = {
      language: ['zh', 'en'].includes(stored.language) ? stored.language : defaults.language,
      interval: Number.isInteger(stored.interval) && stored.interval >= 1 && stored.interval <= 1440 ? stored.interval : defaults.interval,
      monitored: Array.isArray(stored.monitored) ? stored.monitored.filter(value => typeof value === 'string' && /^\d+$/.test(value)) : [],
      decisions: Object.fromEntries(Object.entries(stored.decisions || {}).filter(([key, value]) =>
        /^\d+$/.test(key) && ['pending', 'accepted', 'rejected'].includes(value))),
      loginSeen: stored.loginSeen === true,
      monitorHintSeen: stored.monitorHintSeen === true || (Array.isArray(stored.monitored) && stored.monitored.length > 0)
    };
    for (const field of ['email', 'password', 'cookies']) valid[field] = typeof stored[field] === 'string' ? stored[field] : '';
    config = valid;
  } catch (error) {
    if (error.code !== 'ENOENT') restoreFailed = true;
  }
}

function commit(update) {
  const next = { ...config, ...update };
  if (JSON.stringify(next) === JSON.stringify(config)) return;
  fs.mkdirSync(profile, { recursive: true });
  const temp = configPath + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(next, null, 2), { mode: 0o600 });
  fs.renameSync(temp, configPath);
  config = next;
}

function startSettings() {
  if (win) return { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--background'], name: id };
  return path.join(app.getPath('home'), 'Library/LaunchAgents', id + '.plist');
}

function startupEnabled() {
  if (!app.isPackaged) return false;
  return win ? app.getLoginItemSettings(startSettings()).openAtLogin : mac && fs.existsSync(startSettings());
}

async function setStartup(enabled) {
  if (win) {
    app.setLoginItemSettings({ ...startSettings(), openAtLogin: enabled });
    if (startupEnabled() !== enabled) throw new Error('Login item did not update');
  } else if (mac) {
    const plist = startSettings();
    if (!enabled) {
      await promisify(execFile)('/bin/launchctl', ['bootout', `gui/${process.getuid()}/${id}`]).catch(() => {});
      fs.rmSync(plist, { force: true });
      return;
    }
    const bundle = path.resolve(path.dirname(process.execPath), '../..');
    if (bundle.includes('/AppTranslocation/') || !bundle.endsWith('.app')) throw new Error('Move the app to a permanent path');
    const escapeXML = value => value.replace(/[<>&]/g, character => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[character]);
    const contents = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>${id}</string>
  <key>ProgramArguments</key><array>
    <string>/usr/bin/open</string><string>-a</string><string>${escapeXML(bundle)}</string>
    <string>--args</string><string>--background</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict></plist>`;
    fs.mkdirSync(path.dirname(plist), { recursive: true });
    fs.writeFileSync(plist + '.tmp', contents, { mode: 0o644 });
    fs.renameSync(plist + '.tmp', plist);
  }
}

function snapshot() {
  const { language, interval, email, password, monitored } = config;
  return { ...state, language, interval, email, savedPassword: Boolean(password), monitored,
    needsSetup: needsSetup(), awaitingSignIn: !config.loginSeen && !needsSetup(),
    startup: startupEnabled(), canStart: app.isPackaged && (win || mac) };
}

function publish() {
  if (dashboard && !dashboard.isDestroyed()) dashboard.webContents.send('state', snapshot());
}

function showDock() {
  if (mac && !app.dock.isVisible()) void app.dock.show().catch(() => {});
}

function showDashboard() {
  showDock();
  if (dashboard.isMinimized()) dashboard.restore();
  dashboard.show();
  dashboard.focus();
}

function flashTray() {
  clearInterval(trayFlash);
  let frame = 1;
  tray.setImage(trayIcons[1]);
  trayFlash = setInterval(() => {
    tray.setImage(trayIcons[++frame % 2]);
    if (frame === 16) clearInterval(trayFlash);
  }, 450);
  trayFlash.unref();
}

function notify(title, body, click = showDashboard) {
  flashTray();
  const modal = () => {
    dialogs = dialogs.catch(() => {}).then(() => dialog.showMessageBox({ title: t('brand'), message: title, detail: body, type: 'info' }));
  };
  // Windows toast registration depends on an installed Start Menu shortcut.
  if (win || !Notification.isSupported()) return modal();
  const notice = new Notification({ title, body, icon: path.join(assets, 'logo.png') });
  notifications.add(notice);
  const release = () => notifications.delete(notice);
  notice.once('click', () => { release(); click(); });
  notice.once('close', release);
  notice.once('failed', () => { release(); modal(); });
  notice.show();
  setTimeout(release, 120000).unref();
}

function notifyDecision(paper) {
  notify(t('resultChanged', { status: t(paper.status) }), t('resultLine', paper));
}

function updateTray() {
  tray.setToolTip(t('brand'));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: t('open'), click: showDashboard },
    { label: t('refresh'), click: () => refresh('manual') },
    { label: t(needsSetup() ? 'configureAccount' : 'login'), click: openLogin },
    { type: 'separator' },
    { label: t('quit'), click: () => app.quit() }
  ]));
}

async function credentials() {
  const { email, password } = config;
  if (!email || !password) return null;
  try {
    const { result } = await safeStorage.decryptStringAsync(Buffer.from(password, 'base64'));
    return { email, password: result };
  } catch { return null; }
}

async function openLogin() {
  if (needsSetup()) {
    showDashboard();
    dashboard.webContents.send('open-settings');
    return;
  }
  if (state.session === 'connected') {
    showDashboard();
    refresh('manual');
    return;
  }
  const { email, password } = config;
  const saved = await credentials();
  if (email !== config.email || password !== config.password) return;
  const result = await browser.openLogin(saved);
  if (email !== config.email || password !== config.password) return;
  if (result === 'human' || (result === 'manual' && state.session !== 'connected')) {
    state.message = result;
    publish();
  }
}

function schedule() {
  clearTimeout(timer);
  state.next = config.monitored.length || config.loginSeen ? Date.now() + config.interval * 60000 : null;
  if (state.next) timer = setTimeout(() => refresh('scheduled'), config.interval * 60000);
}

async function signedOut(result) {
  const expired = config.loginSeen;
  state.session = 'offline';
  const saved = await credentials();
  if (result.challenge || state.message === 'human') state.message = 'human';
  else if (reconnectAttempted) state.message = 'manual';
  else if (!expired) state.message = 'loginRequired';
  else state.message = saved ? 'expired' : 'expiredNoCredentials';
  if (expired && !sessionWarned) {
    sessionWarned = true;
    notify(t('sessionLost'), t(state.message), openLogin);
  }
  publish();
  if (!saved || reconnectAttempted) return false;
  reconnectAttempted = true;
  const login = await browser.openLogin(saved, true);
  if (login === 'success') return true;
  state.message = login === 'human' ? 'human' : 'manual';
  return false;
}

async function rememberSession() {
  const cookies = await browser.sessionCookies();
  if (cookies.length && await safeStorage.isAsyncEncryptionAvailable()) {
    const text = JSON.stringify(cookies);
    const previous = config.cookies ? await safeStorage.decryptStringAsync(Buffer.from(config.cookies, 'base64')).catch(() => null) : null;
    if (text !== previous?.result || previous.shouldReEncrypt) commit({ cookies: (await safeStorage.encryptStringAsync(text)).toString('base64') });
  }
}

async function check(trigger) {
  let overview = await browser.scan();
  if (overview.type === 'login') {
    if (!(await signedOut(overview))) return;
    overview = await browser.scan();
    if (overview.type === 'login') {
      await signedOut(overview);
      return;
    }
  }
  if (overview.type !== 'list' || !edasURL(overview.url) || new URL(overview.url).pathname !== '/listConferencesAuthor.php') {
    state.message = 'unexpected';
    return;
  }

  state.session = 'connected';
  reconnectAttempted = false;
  sessionWarned = false;
  const previous = new Map(state.papers.map(paper => [paper.id, paper]));
  const papers = [];
  const origin = new URL(overview.url).origin;
  let lostDetailSession = false;
  for (const paper of overview.papers) {
    if (paper.reason !== 'checkDetail') {
      papers.push(paper);
      continue;
    }
    if (trigger === 'scheduled' && !config.monitored.includes(paper.id)) {
      const old = previous.get(paper.id);
      if (old?.rawStatus === paper.rawStatus && ['detailKeywords', 'detailReject', 'detailUnclear'].includes(old.reason)) {
        papers.push({ ...paper, status: old.status, reason: old.reason });
      } else papers.push(paper);
      continue;
    }
    let detail;
    try {
      if (!lostDetailSession) detail = await browser.scan(`${origin}/editPaper.php?m=${paper.id}`, 'detail');
      if (detail?.type === 'login') lostDetailSession = true;
    } catch { /* Other papers can still be checked. */ }
    if (detail?.type === 'detail' && edasURL(detail.url) && new URL(detail.url).pathname === '/editPaper.php') {
      papers.push({ ...paper, status: detail.status, reason: detail.reason });
    } else papers.push({ ...paper, reason: 'detailError' });
  }

  const { next, changes } = recordDecisions(config.decisions, papers, config.monitored);
  commit({ decisions: next, loginSeen: true });
  state.papers = papers;
  state.last = Date.now();
  state.message = overview.partial ? 'partial' : '';
  for (const paper of changes) notifyDecision(paper);
  if (lostDetailSession) await signedOut({});
  else await rememberSession().catch(() => {});
}

function refresh(trigger) {
  if (settingsBusy || (!config.loginSeen && trigger !== 'signed-in')) return Promise.resolve();
  if (currentRefresh) return currentRefresh;
  clearTimeout(timer);
  state.next = null;
  state.busy = true;
  publish();
  currentRefresh = check(trigger).catch(() => { state.message = 'network'; }).finally(() => {
    currentRefresh = null;
    state.busy = false;
    schedule();
    publish();
  });
  return currentRefresh;
}

function track(id, enabled) {
  if (typeof id !== 'string' || typeof enabled !== 'boolean' ||
      (!state.papers.some(paper => paper.id === id) && !config.monitored.includes(id))) return;
  const monitored = enabled ? [...new Set([...config.monitored, id])] : config.monitored.filter(paper => paper !== id);
  const decisions = { ...config.decisions };
  const status = state.papers.find(paper => paper.id === id)?.status;
  if (!enabled) delete decisions[id];
  else if (['pending', 'accepted', 'rejected'].includes(status)) decisions[id] = status;
  const showHint = enabled && !config.monitorHintSeen;
  commit({ monitored, decisions, monitorHintSeen: config.monitorHintSeen || showHint });
  schedule();
  publish();
  return showHint;
}

async function saveSettings(value) {
  if (settingsBusy) return 'saveFailed';
  settingsBusy = true;
  try {
    await currentRefresh;
    const { language, interval, email, password, forget, startup } = value;
    if (!['zh', 'en'].includes(language) || !Number.isInteger(interval) || interval < 1 || interval > 1440 ||
        typeof email !== 'string' || email.length > 254 || (email && !/^[^\s@]+@[^\s@]+$/.test(email)) ||
        typeof password !== 'string' || password.length > 4096 || (password && !email) ||
        typeof forget !== 'boolean' || typeof startup !== 'boolean') return 'saveFailed';
    const differentUser = email.toLowerCase() !== config.email.toLowerCase();
    const encrypted = password ? (await safeStorage.encryptStringAsync(password)).toString('base64')
      : forget || differentUser ? '' : config.password;
    if (app.isPackaged && startup !== startupEnabled()) {
      try { await setStartup(startup); } catch { return 'startupError'; }
    }
    if (differentUser) {
      await browser.clear();
      commit({ language, interval, email, password: encrypted, cookies: '', loginSeen: false, monitored: [], decisions: {} });
      Object.assign(state, { papers: [], last: null, session: 'offline', message: 'ready' });
      sessionWarned = false;
    } else {
      commit({ language, interval, email, password: encrypted });
      if (!config.loginSeen && (password || forget)) {
        browser.closeLogin();
        state.message = 'ready';
      }
    }
    if (differentUser || password || forget) reconnectAttempted = false;
    updateTray();
    if (config.loginSeen && password) setImmediate(() => refresh('manual'));
    return '';
  } catch {
    return 'saveFailed';
  } finally {
    settingsBusy = false;
    schedule();
    publish();
  }
}

function register(channel, handler) {
  ipcMain.handle(channel, (event, ...args) => {
    if (event.sender !== dashboard.webContents || event.senderFrame?.url !== pathToFileURL(index).href) throw new Error('Invalid application window');
    return handler(...args);
  });
}

async function start() {
  readConfig();
  if (mac && process.argv.includes('--background')) app.dock.hide();
  Menu.setApplicationMenu(null);
  dashboard = new BrowserWindow({
    title: t('brand'), width: 1050, height: 700, minWidth: 425, minHeight: 435,
    show: false, skipTaskbar: false, backgroundColor: '#f6f5fa', icon: path.join(assets, 'logo.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false }
  });
  dashboard.on('close', event => {
    if (!quitting) { event.preventDefault(); dashboard.hide(); }
  });
  dashboard.webContents.on('will-navigate', event => event.preventDefault());
  dashboard.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  trayIcons = (mac ? ['trayTemplate.png', 'trayDimTemplate.png'] : ['tray.png', 'trayDim.png']).map(filename => {
    const icon = nativeImage.createFromPath(path.join(assets, filename));
    if (mac) icon.setTemplateImage(true);
    return icon;
  });
  tray = new Tray(trayIcons[0]);
  updateTray();
  tray.on('click', showDashboard);

  browser = createBrowser(() => refresh('signed-in'), showDock, () => config.language, t);
  register('get', snapshot);
  register('refresh', () => { refresh('manual'); });
  register('login', openLogin);
  register('track', track);
  register('language', language => {
    if (!settingsBusy && ['zh', 'en'].includes(language)) {
      commit({ language });
      updateTray();
      publish();
    }
  });
  register('save', saveSettings);
  register('preview-decision', status => {
    if (['accepted', 'rejected'].includes(status)) notifyDecision({ id: '10001', title: t('previewPaper'), status });
  });
  await dashboard.loadFile(index);
  if (!process.argv.includes('--background')) showDashboard();
  if (restoreFailed) state.message = 'saveFailed';
  if (config.cookies) {
    try {
      const { result: stored } = await safeStorage.decryptStringAsync(Buffer.from(config.cookies, 'base64'));
      await browser.restoreCookies(JSON.parse(stored));
    } catch { /* EDAS can sign in again. */ }
  }
  refresh('manual');
  powerMonitor.on('resume', () => {
    if (state.next && Date.now() >= state.next) refresh('scheduled');
  });
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('activate', () => { if (dashboard) showDashboard(); });
  app.on('second-instance', (_, argv) => { if (dashboard && !argv.includes('--background')) showDashboard(); });
  app.on('before-quit', () => { quitting = true; clearInterval(trayFlash); });
  app.whenReady().then(start).catch(() => app.quit());
}
