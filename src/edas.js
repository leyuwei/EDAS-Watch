'use strict';

// Runs in an isolated Chromium world. Keep all DOM helpers inside this function.
function inspectEDAS(kind) {
  const clean = value => (value || '').replace(/\s+/g, ' ').trim();
  const read = node => clean(node?.innerText ?? node?.textContent);
  const main = document.querySelector('#main, main') || document.body;
  const body = read(main);
  const visible = (node, root = main) => {
    for (let current = node; current; current = current.parentElement) {
      if (current.hidden) return false;
      if (typeof getComputedStyle === 'function') {
        const style = getComputedStyle(current);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
      }
      if (current === root) break;
    }
    return true;
  };
  const login = location.pathname === '/login.php' || document.querySelector('#login-form input[type=password]');
  const challenge = location.pathname.startsWith('/cdn-cgi/') ||
    Boolean(document.querySelector('#challenge-form')) ||
    /^(just a moment|attention required)/i.test(document.title);
  if (login || challenge) return { type: 'login', challenge };
  if (Array.from(document.querySelectorAll('script')).some(script => /redirect\(\s*['"][^'"]*\/login\.php\b/i.test(script.textContent))) {
    return { type: 'redirect' };
  }
  if (/^\s*(access denied|forbidden|service unavailable)\b/i.test(document.title) ||
      /\b(?:you (?:are not authorized|do not have permission)|invalid (?:paper|submission) (?:id|number)|(?:paper|submission) (?:was )?not found)\b/i.test(body)) {
    return { type: 'unexpected' };
  }
  if (kind === 'detail') {
    const reject = /\b(?:reject(?:ed|ion|s)?|not accepted)\b/i;
    const labels = Array.from(main.querySelectorAll('tr, dt, label, .notice-text, .alert, [role=alert], p, h1, h2, h3, h4, th, td, legend, strong, b, div:not(:has(*))'))
      .filter(node => visible(node));
    const rejected = labels.some(node => {
      const value = read(node);
      if (node.matches('tr') && /^(?:status|decision|disposition)\b/i.test(read(node.firstElementChild))) return reject.test(value);
      if (node.matches('dt') && /^(?:status|decision|disposition)\b/i.test(value)) return reject.test(read(node.nextElementSibling));
      if (node.matches('.notice-text, .alert, [role=alert]')) return reject.test(value);
      return /^(?:reject(?:ed|ion)?[.!:]?$|(?:paper |submission )?(?:status|decision)\s*[:–-]|(?:(?:this|the|your) )?(?:paper|submission)\s+(?:(?:has been|was|is)\s+)?(?:rejected|not accepted)\b)/i.test(value) && reject.test(value);
    });
    if (rejected) return { type: 'detail', status: 'rejected', reason: 'detailReject' };
    const keywords = labels.some(node => {
      const value = read(node);
      return /^(?:(?:edit|select|choose|add|update)\s+)?conference keywords\b/i.test(value) ||
        (node.matches('.notice-text') && /\(conference keywords\)[.!]?$/i.test(value));
    });
    if (keywords || (main.childElementCount === 0 && /^conference keywords\b/i.test(body))) {
      return { type: 'detail', status: 'accepted', reason: 'detailKeywords' };
    }
    return { type: 'detail', status: 'unknown', reason: 'detailUnclear' };
  }

  const isGreen = value => {
    value = (value || '').trim().toLowerCase();
    if (/^(?:green|lime|lightgreen|palegreen|darkgreen|forestgreen)$/.test(value)) return true;
    let channels;
    if (/^#[0-9a-f]{3}$/.test(value)) channels = [...value.slice(1)].map(d => parseInt(d + d, 16));
    else if (/^#[0-9a-f]{6}$/.test(value)) channels = value.slice(1).match(/../g).map(d => parseInt(d, 16));
    else if (value.startsWith('rgb')) channels = value.match(/[\d.]+/g)?.map(Number);
    if (!channels || channels.length < 3) return false;
    const [red, green, blue, alpha = 1] = channels;
    return alpha > 0.05 && green >= red + 9 && green >= blue + 5;
  };
  const green = (cell, row) => [cell, row].some(node => {
    if (/\b(?:bg-success(?:-subtle)?|table-success)\b/.test(node.className)) return true;
    if (isGreen(node.getAttribute('bgcolor')) || isGreen(node.style?.backgroundColor)) return true;
    if (typeof getComputedStyle !== 'function') return false;
    const style = getComputedStyle(node);
    return [style.backgroundColor, style.getPropertyValue('--bs-table-bg'),
      style.getPropertyValue('--bs-table-bg-state'), style.getPropertyValue('--bs-table-bg-type')]
      .some(isGreen);
  });
  const action = cell => Boolean(cell && (
    Array.from(cell.querySelectorAll('a[href], button, input, [role=button], img, i, svg, .fa, [class*="fa-"], [class*="bi-"]')).some(node => visible(node, cell)) ||
    [cell, ...cell.querySelectorAll('*')].some(node => visible(node, cell) && [...node.childNodes].some(child =>
      child.nodeType === 3 && /[+＋✕✖×✗⊞⊗⊕❌✚✛]|\b(?:add|delete|withdraw|unwithdraw)\b/i.test(child.textContent)))
  ));
  const linkFrom = (cell, anyPaperLink = false) => {
    for (const link of cell?.querySelectorAll('a[href]') || []) {
      try {
        const url = new URL(link.getAttribute('href'), location.href);
        if (url.protocol !== 'https:' || !['edas.info', 'www.edas.info'].includes(url.host) || url.username || url.password) continue;
        if (!anyPaperLink && !/\/(?:showPaper|editPaper|viewPaper|paper|showManuscript|editPaperAuthors)\.php$/i.test(url.pathname)) continue;
        const id = url.searchParams.get('m') || url.searchParams.get('paperid') || url.searchParams.get('paper');
        if (/^\d+$/.test(id || '')) return { id, url };
      } catch { /* Ignore malformed links. */ }
    }
    return null;
  };
  const rows = new Map();
  let recognized = false;
  let unreadable = false;
  for (const table of main.querySelectorAll('table')) {
    let columns;
    let conference = '';
    let conferenceRowSpan = 0;
    for (const row of table.rows || table.querySelectorAll('tr')) {
      if (row.closest('table') !== table) continue;
      const cells = Array.from(row.cells || row.children);
      const headings = cells.map(cell => clean([
        read(cell), cell.getAttribute('title'), cell.getAttribute('aria-label'),
        ...Array.from(cell.querySelectorAll('[title], [aria-label]'), child => child.getAttribute('title') || child.getAttribute('aria-label'))
      ].filter(Boolean).join(' ')).toLowerCase());
      if (cells.some(cell => cell.matches('th')) || headings.some(label => /\bpaper title\b/.test(label))) {
        const title = headings.findIndex(label => /\b(?:paper|proposal|submission|manuscript) title\b|^title$/.test(label));
        const status = headings.findIndex(label => /^status\b/.test(label));
        if (title >= 0 && status >= 0) {
          columns = {
            title, status,
            conference: headings.findIndex(label => /^(?:conference|journal|grant)\b/.test(label)),
            id: headings.findIndex(label => /^(?:(?:paper|proposal|submission) )?(?:id|number|#)$/.test(label)),
            authors: headings.findIndex(label => /\b(?:add|delete|edit|manage)\b.*\bauthors?\b|^authors$/.test(label)),
            withdraw: headings.findIndex(label => /\b(?:withdraw|unwithdraw)\b/.test(label))
          };
          recognized = true;
          continue;
        }
      }
      if (!columns) continue;
      if (conferenceRowSpan > 0) {
        cells.splice(columns.conference, 0, undefined);
        conferenceRowSpan--;
      } else if (cells[columns.conference]) {
        conferenceRowSpan = Math.max(0, Number(cells[columns.conference].getAttribute('rowspan')) - 1);
      }
      if (cells.length <= Math.max(columns.title, columns.status)) continue;
      const fullWidth = cells.length === 1 && Number(cells[0].getAttribute('colspan')) > 1;
      if (fullWidth) continue;
      const titleCell = cells[columns.title];
      const title = read(titleCell);
      const listedId = read(cells[columns.id]);
      const titleLink = linkFrom(titleCell, true);
      const id = titleLink?.id || linkFrom(row)?.id || (/^#?\d+$/.test(listedId) ? listedId.replace('#', '') : '');
      if (!title || !id) {
        if (title && !/^(?:no (?:matching |submitted )?(?:papers|records|submissions)|nothing to display)\b/i.test(read(row))) unreadable = true;
        continue;
      }
      if (read(cells[columns.conference])) conference = read(cells[columns.conference]);
      const statusCell = cells[columns.status];
      const rawStatus = read(statusCell) || clean(statusCell.getAttribute('title'));
      let status = 'unknown';
      let reason = 'actionsUnknown';
      if (/reject/i.test(rawStatus)) [status, reason] = ['rejected', 'listReject'];
      else if (/^accepted\b/i.test(rawStatus)) [status, reason] = ['accepted', 'listAccepted'];
      else if (green(statusCell, row)) [status, reason] = ['accepted', 'listGreen'];
      else if (action(cells[columns.authors]) || action(cells[columns.withdraw])) [status, reason] = ['pending', 'actionsPresent'];
      else if (cells[columns.authors] && cells[columns.withdraw]) reason = 'checkDetail';
      const url = titleLink?.url;
      const paper = { id, title, conference, rawStatus, status, reason };
      if (url && /^\/(?:showPaper|viewPaper|paper|editPaper)\.php$/i.test(url.pathname)) {
        const idKey = ['m', 'paperid', 'paper'].find(key => url.searchParams.get(key) === id);
        paper.url = `${url.origin}${url.pathname}?${idKey}=${id}`;
      }
      rows.set(id, paper);
    }
  }
  const empty = /\byou (?:have not (?:yet )?submitted|(?:do not have any|have no) (?:papers|submissions))\b|\bno (?:matching |submitted )?(?:papers|submissions)(?: (?:were )?found| to display| to show)\b|\bno data available in table\b|\bno (?:papers|submissions)[.!]?$/i.test(body);
  if (rows.size || (!unreadable && (recognized || empty))) {
    return { type: 'list', papers: [...rows.values()], partial: unreadable };
  }
  return { type: 'unexpected' };
}

function recordDecisions(previous, papers, monitored) {
  const next = { ...previous };
  const changes = [];
  for (const paper of papers) {
    if (!monitored.includes(paper.id) || !['accepted', 'rejected', 'pending'].includes(paper.status)) continue;
    const before = next[paper.id];
    if (paper.status !== before && (before || paper.status !== 'pending')) changes.push(paper);
    next[paper.id] = paper.status;
  }
  return { next, changes };
}

module.exports = { inspectEDAS, recordDecisions };
