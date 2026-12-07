'use strict';

async function setupToolbar() {
  const language = await window.edasLogin.language();
  const t = key => translate(language, key);
  const title = document.getElementById('verify-title');
  const hint = document.getElementById('verify-hint');
  const reload = document.getElementById('reload');
  document.documentElement.lang = language === 'zh' ? 'zh-CN' : 'en';
  title.textContent = t('loginTitle');
  hint.textContent = t('verificationHint');
  reload.textContent = t('forceRefresh');
  reload.addEventListener('click', async () => {
    reload.disabled = true;
    try {
      hint.textContent = t('refreshing');
      hint.textContent = t(await window.edasLogin.refresh() ? 'verificationHint' : 'reloadFailed');
    } catch {
      hint.textContent = t('reloadFailed');
    } finally {
      reload.disabled = false;
    }
  });
}

setupToolbar().catch(() => {
  document.getElementById('verify-title').textContent = 'EDAS Watch';
  document.getElementById('verify-hint').textContent = translate(navigator.language.startsWith('zh') ? 'zh' : 'en', 'bootFailed');
  document.getElementById('reload').disabled = true;
});
