'use strict';

const { BrowserWindow, WebContentsView, session } = require('electron');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { setTimeout: delay } = require('node:timers/promises');
const { inspectEDAS } = require('./edas');

const LIST = 'https://edas.info/listConferencesAuthor.php';
const loginPage = new URL('/login.php', LIST);
loginPage.searchParams.set('rurl', Buffer.from(LIST + '?').toString('base64'));
const toolbar = path.join(__dirname, 'login.html');
const toolbarHeight = 90;
const hosts = ['edas.info', 'www.edas.info'];
const edasURL = url => {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && hosts.includes(parsed.host) && !parsed.username && !parsed.password;
  } catch { return false; }
};

function createBrowser(onLogin, onShow, language, t) {
  const profile = session.fromPartition('persist:edas');
  profile.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
  profile.setPermissionCheckHandler(() => false);
  profile.on('will-download', event => event.preventDefault());
  const remote = { session: profile, sandbox: true, contextIsolation: true, nodeIntegration: false };
  let scanner;
  let loginWindow;

  function guardPage(contents, interactive) {
    contents.setWindowOpenHandler(() => ({ action: 'deny' }));
    const guard = (event, legacyURL) => {
      const url = event.url || legacyURL || '';
      if (!edasURL(url) && !(interactive && url.startsWith('https://challenges.cloudflare.com/'))) event.preventDefault();
    };
    contents.on('will-navigate', guard);
    contents.on('will-redirect', guard);
  }

  function evaluate(contents, fn, ...args) {
    return contents.executeJavaScriptInIsolatedWorld(1, [{
      code: `(${fn.toString()})(${args.map(arg => JSON.stringify(arg)).join(',')})`
    }]);
  }

  async function load(contents, url, options) {
    const timeout = new AbortController();
    try {
      await Promise.race([
        contents.loadURL(url, options).catch(error => {
          if (error.code !== 'ERR_ABORTED') throw error;
        }),
        delay(22000, null, { signal: timeout.signal }).then(() => { throw new Error('EDAS request timed out'); })
      ]);
    } finally {
      timeout.abort();
    }
  }

  async function inspect(contents, kind) {
    let result;
    for (let i = 0; i < 16; i++) {
      if (contents.isDestroyed()) throw new Error('EDAS window closed');
      const url = contents.getURL();
      if (edasURL(url)) {
        try {
          result = await evaluate(contents, inspectEDAS, kind);
          if (result && !['redirect', 'unexpected'].includes(result.type)) return result;
        } catch (error) {
          if (contents.isDestroyed()) throw error;
        }
      } else if (url.startsWith('https://challenges.cloudflare.com/')) {
        return { type: 'login', challenge: true };
      }
      await delay(180);
    }
    return result?.type === 'redirect' ? { type: 'login' } : { type: 'unexpected' };
  }

  async function scan(url = LIST, kind = 'list') {
    if (!scanner || scanner.isDestroyed()) {
      scanner = new BrowserWindow({ show: false, skipTaskbar: true, webPreferences: remote });
      guardPage(scanner.webContents, false);
    }
    const contents = scanner.webContents;
    try {
      await load(contents, url);
      const result = await inspect(contents, kind);
      return { ...result, url: contents.getURL() };
    } catch (error) {
      if (!scanner.isDestroyed()) scanner.destroy();
      throw error;
    }
  }

  function formState(credentials, submit) {
    const form = document.querySelector('form#login-form');
    const email = form?.querySelector('input[name=username]');
    const password = form?.querySelector('input[name=password][type=password]');
    if (!form || !email || !password || new URL(form.action).origin !== location.origin ||
        new URL(form.action).pathname !== '/login.php' || form.method.toLowerCase() !== 'post') return 'unavailable';
    if (credentials) {
      email.value = credentials.email;
      password.value = credentials.password;
    }
    if (form.querySelector('.cf-turnstile, .h-captcha, .g-recaptcha')) return 'human';
    if (submit && credentials && form.checkValidity()) {
      form.requestSubmit(form.querySelector('button[name=logon]') || undefined);
      return 'submitted';
    }
    return 'ready';
  }

  async function authenticated(contents) {
    const url = contents.getURL();
    if (!edasURL(url)) return false;
    const page = new URL(url).pathname;
    if (!/^\/(?:index\.php|listConferencesAuthor\.php)?$/.test(page)) return false;
    if (page !== '/listConferencesAuthor.php') {
      return evaluate(contents, () => Boolean(document.querySelector('a[href*="logout.php" i], a[href*="logoff.php" i]')));
    }
    return (await inspect(contents, 'list')).type === 'list';
  }

  function reveal(window) {
    if (window.isMinimized()) window.restore();
    window.show();
    onShow();
    window.focus();
  }

  async function openLogin(credentials, automatic = false) {
    if (loginWindow && !loginWindow.isDestroyed()) {
      if (!automatic) reveal(loginWindow);
      return 'open';
    }
    const window = new BrowserWindow({
      show: false, skipTaskbar: false, width: 850, height: 720, minWidth: 470, minHeight: 400,
      title: t('loginTitle'), icon: path.join(__dirname, '../assets/logo.png'),
      webPreferences: { preload: path.join(__dirname, 'login-preload.js'), sandbox: true, contextIsolation: true }
    });
    loginWindow = window;
    const view = new WebContentsView({ webPreferences: remote });
    const contents = view.webContents;
    guardPage(contents, true);
    window.contentView.addChildView(view);
    const layout = () => {
      const [width, height] = window.getContentSize();
      view.setBounds({ x: 0, y: toolbarHeight, width, height: height - toolbarHeight });
    };
    window.on('resize', layout);
    layout();
    window.on('closed', () => {
      loginWindow = null;
      if (!contents.isDestroyed()) contents.close();
    });

    const chrome = window.webContents;
    chrome.on('will-navigate', event => event.preventDefault());
    chrome.setWindowOpenHandler(() => ({ action: 'deny' }));
    const fromToolbar = event => event.senderFrame?.url === pathToFileURL(toolbar).href;
    const fill = submit => {
      const url = contents.getURL();
      if (edasURL(url) && new URL(url).pathname === '/login.php') {
        return evaluate(contents, formState, credentials, submit);
      }
      return Promise.resolve('unavailable');
    };
    const success = () => {
      if (window.isDestroyed()) return;
      window.destroy();
      onLogin();
    };
    let initializing = true;
    contents.on('did-finish-load', () => {
      if (!initializing) authenticated(contents).then(connected => {
        if (connected) success();
      }).catch(() => {});
    });
    chrome.ipc.handle('edas-login-language', event => fromToolbar(event) ? language() : null);
    chrome.ipc.handle('edas-login-refresh', async event => {
      if (!fromToolbar(event)) return false;
      try {
        await load(contents, loginPage.href, { extraHeaders: 'Cache-Control: no-cache\nPragma: no-cache' });
        await fill(false);
        return true;
      } catch { return false; }
    });

    try {
      await window.loadFile(toolbar);
      if (!automatic) reveal(window);
      await load(contents, loginPage.href);
      if (await authenticated(contents)) {
        success();
        return 'success';
      }
      const state = await fill(automatic);
      if (state === 'human' || contents.getURL().startsWith('https://challenges.cloudflare.com/') ||
          (edasURL(contents.getURL()) && new URL(contents.getURL()).pathname.startsWith('/cdn-cgi/'))) return 'human';
      if (state === 'submitted') {
        for (let i = 0; i < 20 && !window.isDestroyed(); i++) {
          await delay(300);
          if (!contents.isDestroyed() && await authenticated(contents)) {
            success();
            return 'success';
          }
        }
      }
      return 'manual';
    } catch {
      return 'manual';
    } finally {
      initializing = false;
      if (automatic && !window.isDestroyed()) reveal(window);
    }
  }

  async function clear() {
    for (const window of [scanner, loginWindow]) if (window && !window.isDestroyed()) window.destroy();
    await profile.clearStorageData();
  }

  async function sessionCookies() {
    await profile.cookies.flushStore();
    const cookies = await profile.cookies.get({});
    return cookies.filter(cookie => cookie.session && hosts.includes(cookie.domain.replace(/^\./, '')));
  }

  async function restoreCookies(cookies) {
    for (const cookie of cookies) {
      const host = cookie.domain.replace(/^\./, '');
      if (!hosts.includes(host)) continue;
      const url = `https://${host}${cookie.path || '/'}`;
      const existing = await profile.cookies.get({ url, name: cookie.name });
      if (existing.length) continue;
      const details = { url, name: cookie.name, value: cookie.value, path: cookie.path, secure: cookie.secure, httpOnly: cookie.httpOnly, sameSite: cookie.sameSite };
      if (!cookie.hostOnly) details.domain = cookie.domain;
      await profile.cookies.set(details).catch(() => {});
    }
  }

  const closeLogin = () => loginWindow?.destroy();
  return { scan, openLogin, closeLogin, clear, sessionCookies, restoreCookies };
}

module.exports = { LIST, createBrowser, edasURL };
