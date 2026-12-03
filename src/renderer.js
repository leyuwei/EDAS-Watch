'use strict';

const $ = id => document.getElementById(id);
let view;
let filter = 'all';
let offerSetup = true;
const t = (key, values) => translate(view?.language, key, values);
const decisionOrder = { pending: 0, accepted: 1, rejected: 2, unknown: 3 };

function date(node, timestamp) {
  node.textContent = timestamp ? new Intl.DateTimeFormat(view.language === 'zh' ? 'zh-CN' : 'en', {
    dateStyle: 'short', timeStyle: 'short'
  }).format(timestamp) : t('none');
  node.dateTime = timestamp ? new Date(timestamp).toISOString() : '';
}

function row(paper) {
  const tr = document.createElement('tr');
  const watchCell = tr.insertCell();
  const label = document.createElement('label');
  const check = document.createElement('input');
  check.type = 'checkbox';
  check.checked = view.monitored.includes(paper.id);
  tr.classList.toggle('watched', check.checked);
  check.id = 'watch-' + paper.id;
  check.setAttribute('aria-label', `${t('watch')} ${paper.title}`);
  check.addEventListener('change', async () => {
    try {
      if (await window.watcher.track(paper.id, check.checked)) $('watch-hint').showModal();
    } catch { check.checked = !check.checked; }
  });
  label.append(check);
  watchCell.append(label);

  const titleCell = tr.insertCell();
  const title = document.createElement('strong');
  title.textContent = paper.title;
  const meta = document.createElement('div');
  meta.className = 'meta';
  meta.textContent = [paper.conference, '#' + paper.id].filter(Boolean).join(' · ');
  titleCell.append(title, meta);

  const decision = document.createElement('span');
  decision.className = 'status ' + paper.status;
  decision.textContent = t(paper.status);
  tr.insertCell().append(decision);

  const evidence = tr.insertCell();
  evidence.className = 'evidence';
  evidence.textContent = t(paper.reason);
  if (paper.rawStatus) evidence.title = 'EDAS Status: ' + paper.rawStatus;
  return tr;
}

function render(state) {
  view = state;
  const focus = document.activeElement?.id;
  document.documentElement.lang = view.language === 'zh' ? 'zh-CN' : 'en';
  for (const node of document.querySelectorAll('[data-t]')) node.textContent = t(node.dataset.t);
  $('language').textContent = view.language === 'zh' ? 'EN' : '中文';
  $('language').setAttribute('aria-label', view.language === 'zh' ? 'Switch to English' : '切换为简体中文');
  $('dismiss').setAttribute('aria-label', t('close'));
  $('connection').textContent = t(view.needsSetup ? 'setupPending' : view.session);
  $('connection').classList.toggle('connected', view.session === 'connected');
  const promptSignIn = view.awaitingSignIn && view.message === 'ready';
  $('message').textContent = promptSignIn ? t('accountSaved') : !view.needsSetup && view.message ? t(view.message) : '';
  $('message').classList.toggle('next-step', promptSignIn);
  $('login-label').textContent = t(view.needsSetup ? 'configureAccount' : 'login');
  $('login').classList.toggle('primary', view.awaitingSignIn);
  $('refresh').classList.toggle('primary', !view.awaitingSignIn);
  $('refresh').disabled = view.busy || view.needsSetup || view.awaitingSignIn;
  $('refresh-label').textContent = t(view.busy ? 'refreshing' : 'refresh');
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
  if (focus?.startsWith('watch-')) $(focus)?.focus({ preventScroll: true });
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
window.watcher.onOpenSettings(() => openSettings('email'));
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
      email: $('email').value.trim(), password: $('password').value, forget: $('forget').checked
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

window.watcher.get().then(render);
window.watcher.subscribe(render);
