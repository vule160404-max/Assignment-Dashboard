function renderStatus(resp) {
  const verEl = document.getElementById('ver');
  const appCard = document.getElementById('appStatus');
  const appText = document.getElementById('appText');
  const hixCard = document.getElementById('hixStatus');
  const hixText = document.getElementById('hixText');
  if (verEl && resp?.extensionVersion) verEl.textContent = `v${resp.extensionVersion}`;

  const appCount = Number(resp?.appTabCount || 0);
  if (appCard && appText) {
    appCard.className = appCount > 0 ? 'card ok' : 'card warn';
    appText.textContent =
      appCount > 0
        ? `Đã gắn cầu nối cho ${appCount} tab AssignMart (assignmart.forum).`
        : 'Chưa thấy tab assignmart.forum đang mở.';
  }

  const hixCount = Array.isArray(resp?.hixTabs) ? resp.hixTabs.length : 0;
  if (hixCard && hixText) {
    hixCard.className = hixCount > 0 ? 'card ok' : 'card warn';
    hixText.textContent =
      hixCount > 1
        ? `Sẵn sàng ${hixCount} tab hixbypass.com (chạy song song 1 bài dài hoặc nhiều bài).`
        : hixCount === 1
          ? 'Đã kết nối 1 tab hixbypass.com.'
          : 'Chưa thấy tab hixbypass.com. Hãy mở và đăng nhập.';
  }
}

function refreshStatus(reinject = false) {
  chrome.runtime.sendMessage({ type: 'CHECK_HIX_TAB', reinject }, (resp) => {
    if (chrome.runtime.lastError) return;
    renderStatus(resp);
  });
}

document.getElementById('btnReconnect')?.addEventListener('click', () => refreshStatus(true));
document.getElementById('btnOpenHix')?.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://hixbypass.com/' });
});
document.getElementById('btnOpenApp')?.addEventListener('click', () => {
  chrome.tabs.create({ url: 'https://assignmart.forum/admin/humanizer' });
});

refreshStatus(true);
