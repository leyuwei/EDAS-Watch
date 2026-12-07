'use strict';

const { protocol } = require('electron');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

const scheme = 'edas-watch';
const origin = scheme + '://app';
const dashboardURL = origin + '/src/index.html';
const loginURL = origin + '/src/login.html';
const files = new Map([
  ['/src/index.html', 'text/html; charset=utf-8'],
  ['/src/login.html', 'text/html; charset=utf-8'],
  ['/src/style.css', 'text/css; charset=utf-8'],
  ['/src/i18n.js', 'text/javascript; charset=utf-8'],
  ['/src/renderer.js', 'text/javascript; charset=utf-8'],
  ['/src/login-toolbar.js', 'text/javascript; charset=utf-8'],
  ['/assets/logo.png', 'image/png'],
  ['/assets/decision-chime.wav', 'audio/wav']
]);

protocol.registerSchemesAsPrivileged([{ scheme, privileges: { standard: true, secure: true, stream: true } }]);

function serveUI() {
  protocol.handle(scheme, async request => {
    const url = new URL(request.url);
    const type = files.get(url.pathname);
    if (url.host !== 'app' || request.method !== 'GET' || !type) return new Response(null, { status: 404 });
    try {
      const body = await readFile(path.join(__dirname, '..', url.pathname.slice(1)));
      return new Response(body, { headers: {
        'Content-Type': type, 'Content-Length': String(body.length), 'X-Content-Type-Options': 'nosniff'
      } });
    } catch {
      return new Response('EDAS Watch resource could not be loaded.', { status: 500 });
    }
  });
}

function fromUI(event, contents, url) {
  return event.sender === contents && event.senderFrame === contents.mainFrame && event.senderFrame.url === url;
}

module.exports = { serveUI, dashboardURL, loginURL, fromUI };
