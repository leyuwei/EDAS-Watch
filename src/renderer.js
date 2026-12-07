'use strict';

const $ = id => document.getElementById(id);
const bridge = window.watcher;
let view;
let filter = 'all';
let offerSetup = true;
let playingAlarm = false;
const t = (key, values) => translate(view?.language, key, values);
const decisionOrder = { pending: 0, accepted: 1, rejected: 2, unknown: 3 };

function date(node, timestamp, seconds = false) {
  node.textContent = timestamp ? new Intl.DateTimeFormat(view.language === 'zh' ? 'zh-CN' : 'en', {
    dateStyle: 'short', timeStyle: seconds ? 'medium' : 'short'
  }).format(timestamp) : t('none');
  node.dateTime = timestamp ? new Date(timestamp).toISOString() : '';
}

function row(paper) {
  const tr = document.createElement('tr');
  const watchCell = tr.insertCell();
  const watched = view.monitored.includes(paper.id);
  tr.classList.toggle('watched', watched);
  const watch = document.createElement('button');
  watch.type = 'button';
  watch.id = 'watch-' + paper.id;
  watch.className = 'watch-toggle';
  watch.title = t(watched ? 'stopWatch' : 'startWatch');
  watch.setAttribute('aria-label', `${watch.title} · ${paper.title}`);
  watch.setAttribute('aria-pressed', String(watched));
  const radar = document.createElement('span');
  radar.className = 'radar-icon';
  radar.setAttribute('aria-hidden', 'true');
  watch.append(radar);
  watch.addEventListener('click', async () => {
    watch.disabled = true;
    try {
      if (await window.watcher.track(paper.id, !watched)) $('watch-hint').showModal();
    } catch { render(view); }
    finally { watch.disabled = false; }
  });
  watchCell.append(watch);

  const titleCell = tr.insertCell();
  const title = document.createElement('strong');
  title.textContent = paper.title;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [paper.conference, '#' + paper.id].filter(Boolean).join(' · ');
  const actions = document.createElement('div');
  actions.className = 'paper-actions';
  const refresh = document.createElement('button');
  refresh.type = 'button';
  refresh.id = 'refresh-' + paper.id;
  refresh.textContent = view.refreshingPaper === paper.id ? t('refreshing') : `↻ ${t('rowRefresh')}`;
  refresh.title = t('refreshPaper');
  refresh.setAttribute('aria-label', `${refresh.title} · ${paper.title}`);
  refresh.disabled = view.busy;
  refresh.addEventListener('click', () => window.watcher.refreshPaper(paper.id));
  const open = document.createElement('button');
  open.type = 'button';
  open.id = 'open-' + paper.id;
  open.textContent = '↗ EDAS';
  open.title = t('openPaper');
  open.setAttribute('aria-label', `${open.title} · ${paper.title}`);
  open.addEventListener('click', () => window.watcher.openPaper(paper.id));
  const copy = document.createElement('button');
  copy.type = 'button';
  copy.id = 'copy-' + paper.id;
  copy.textContent = t('copyTitle');
  copy.title = t('copyTitle');
  copy.addEventListener('click', async () => {
    try {
      copy.textContent = t(await bridge.copyTitle(paper.id) ? 'titleCopied' : 'copyFailed');
    } catch { copy.textContent = t('copyFailed'); }
    setTimeout(() => { copy.textContent = t('copyTitle'); }, 1600);
  });
  actions.append(refresh, open, copy);
  titleCell.append(title, meta, actions);

  const decision = document.createElement('span');
  decision.className = 'status ' + paper.status;
  decision.textContent = t(paper.status);
  tr.insertCell().append(decision);

  const evidence = tr.insertCell();
  evidence.className = 'evidence';
  evidence.textContent = t(paper.reason);
  if (paper.rawStatus) evidence.title = 'EDAS Status: ' + paper.rawStatus;
  if (paper.checkedAt) {
    const checked = document.createElement('time');
    date(checked, paper.checkedAt, true);
    evidence.append(document.createElement('br'), `${t('lastChecked')} `, checked);
  }
  return tr;
}

function renderLog() {
  const list = $('activity-list');
  const top = list.scrollTop;
  list.replaceChildren(...view.activity.map(({ at, event, values }) => {
    const item = document.createElement('li');
    const time = document.createElement('time');
    date(time, at, true);
    const message = document.createElement('span');
    message.textContent = t(event, {
      ...values,
      status: values.status ? t(values.status) : '',
      message: values.message ? t(values.message) : ''
    });
    item.append(time, message);
    return item;
  }));
  list.scrollTop = top;
}

function render(state) {
  view = state;
  const focus = document.activeElement?.id;
  document.documentElement.lang = view.language === 'zh' ? 'zh-CN' : 'en';
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  $('dashboard').inert = false;
  $('boot-status').hidden = true;
  $('update-note').hidden = !view.update;
  $('update-text').textContent = view.update ? t('updateAvailable', view.update) : '';
  $('alarm-note').hidden = !view.alarm;
  if (view.alarm !== playingAlarm) {
    const audio = $('decision-audio');
    playingAlarm = view.alarm;
    if (playingAlarm) {
      void audio.play().catch(() => {
        if (playingAlarm) $('alarm-status').textContent = t('musicFailed');
      });
    } else {
      audio.pause();
      audio.currentTime = 0;
    }
  }
  $('language').textContent = view.language === 'zh' ? 'EN' : '中文';
  $('language').setAttribute('aria-label', view.language === 'zh' ? 'Switch to English' : '切换为简体中文');
  $('dismiss').setAttribute('aria-label', t('close'));
  $('close-activity').setAttribute('aria-label', t('close'));
  $('connection').textContent = t(view.needsSetup ? 'setupPending' : view.session);
  $('connection').classList.toggle('connected', view.session === 'connected');
  const promptSignIn = view.awaitingSignIn && view.message === 'ready';
  $('message').textContent = promptSignIn ? t('accountSaved') : !view.needsSetup && view.message ? t(view.message) : '';
  $('message').classList.toggle('next-step', promptSignIn);
  $('login-label').textContent = t(view.needsSetup ? 'configureAccount' : 'login');
  $('login').classList.toggle('primary', view.awaitingSignIn);
  $('refresh').classList.toggle('primary', !view.awaitingSignIn);
  $('refresh').disabled = view.busy || view.needsSetup || view.awaitingSignIn;
  $('refresh-label').textContent = t(view.busy && !view.refreshingPaper ? 'refreshing' : 'refresh');
  $('all-count').textContent = view.papers.length;
  $('monitored-count').textContent = view.monitored.length;
  $('cadence').textContent = view.monitored.length ? t('cadence', { n: view.interval }) : '';
  $('watch-hint-body').textContent = t('watchInterval', { n: view.interval });
  for (const id of ['all', 'monitored']) $(id).setAttribute('aria-pressed', String(filter === id));

  const listed = view.papers
    .filter(paper => filter === 'all' || view.monitored.includes(paper.id))
    .sort((left, right) => decisionOrder[left.status] - decisionOrder[right.status]);
  $('rows').replaceChildren(...listed.map(row));
  $('empty').hidden = listed.length > 0;
  const emptyTitle = view.needsSetup ? 'configureAccount' : view.busy ? 'loading' :
    view.session !== 'connected' ? 'loginRequired' : filter === 'monitored' ? 'emptyMonitored' : 'empty';
  $('empty-title').textContent = t(emptyTitle);
  $('empty-description').textContent = emptyTitle === 'emptyMonitored' ? t('selectHint') : '';
  date($('last'), view.last);
  date($('next'), view.next);
  if (focus && /^(?:watch|refresh|open|copy)-\d+$/.test(focus)) $(focus)?.focus({ preventScroll: true });
  if ($('activity-dialog').open) renderLog();
  if (offerSetup && view.needsSetup) {
    offerSetup = false;
    openSettings('email');
  }
}

function openSettings(focus) {
  if (!view || $('preferences').open) return;
  $('settings-title').textContent = t(view.needsSetup ? 'configureAccount' : 'settings');
  $('setup-help').hidden = !view.needsSetup;
  $('select-language').value = view.language;
  $('interval').value = view.interval;
  $('startup').checked = view.startup;
  $('startup').disabled = !view.canStart;
  $('decision-music').checked = view.decisionMusic;
  $('email').value = view.email;
  $('email').required = view.needsSetup;
  $('password').value = '';
  $('password').required = view.needsSetup && !view.savedPassword;
  $('password').placeholder = view.savedPassword ? t('savedPassword') : '';
  $('forget').checked = false;
  $('forget-line').hidden = !view.savedPassword;
  $('form-error').hidden = true;
  $('preferences').showModal();
  if (focus) $(focus).focus();
}
$('settings').addEventListener('click', () => openSettings(view.needsSetup ? 'email' : null));
$('stop-alarm').addEventListener('click', () => bridge.stopAlarm());
$('open-update').addEventListener('click', () => bridge.openUpdate());
$('watch-hint-dismiss').addEventListener('click', () => $('watch-hint').close());
$('watch-hint-settings').addEventListener('click', () => {
  $('watch-hint').close();
  openSettings('interval');
});
$('preferences').addEventListener('close', () => {
  $('password').value = '';
  if (view.awaitingSignIn) $('login').focus();
});
for (const id of ['cancel', 'dismiss']) $(id).addEventListener('click', () => $('preferences').close());
for (const id of ['all', 'monitored']) $(id).addEventListener('click', () => { filter = id; render(view); });
$('refresh').addEventListener('click', () => window.watcher.refresh());
$('login').addEventListener('click', () => window.watcher.login());
$('activity').addEventListener('click', () => {
  if (!view) return;
  renderLog();
  $('activity-dialog').showModal();
});
$('close-activity').addEventListener('click', () => $('activity-dialog').close());
for (const status of ['accepted', 'rejected']) {
  $('preview-' + status).addEventListener('click', () => window.watcher.previewDecision(status));
}
$('language').addEventListener('click', () => window.watcher.language(view.language === 'zh' ? 'en' : 'zh'));
$('form').addEventListener('submit', async event => {
  event.preventDefault();
  $('save').disabled = true;
  $('save').textContent = t('saving');
  let error;
  try {
    error = await window.watcher.save({
      language: $('select-language').value, interval: $('interval').valueAsNumber, startup: $('startup').checked,
      email: $('email').value.trim(), password: $('password').value, forget: $('forget').checked,
      decisionMusic: $('decision-music').checked
    });
  } catch { error = 'saveFailed'; }
  $('save').disabled = false;
  $('save').textContent = t('save');
  if (!error) $('preferences').close();
  else {
    $('form-error').textContent = t(error);
    $('form-error').hidden = false;
  }
});

async function initialize() {
  try {
    bridge.onOpenSettings(() => openSettings('email'));
    bridge.subscribe(render);
    render(await bridge.get());
  } catch {
    $('boot-status').textContent = t('bootFailed');
  }
}

initialize();
