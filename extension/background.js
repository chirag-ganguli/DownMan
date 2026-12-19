// Sends links to the local DownMan app. Right-click any link, or enable "Capture browser downloads" in options.
async function cfg() {
  const c = await chrome.storage.local.get({ port: 6860, token: '', capture: false });
  return c;
}

async function send(url, referrer) {
  const { port, token } = await cfg();
  if (!token) { chrome.runtime.openOptionsPage(); return false; }
  let cookie = '';
  try {
    const cookies = await chrome.cookies.getAll({ url });
    cookie = cookies.map(c => `${c.name}=${c.value}`).join('; ');
  } catch { /* cookies optional */ }
  try {
    const r = await fetch(`http://127.0.0.1:${port}/add`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-DownMan-Token': token },
      body: JSON.stringify({ url, referrer, cookie })
    });
    return r.ok;
  } catch { return false; }
}

function note(msg) {
  chrome.notifications.create({ type: 'basic', iconUrl: 'icon.png', title: 'DownMan', message: msg });
}

chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({ id: 'dm-link', title: 'Download with DownMan', contexts: ['link', 'video', 'audio', 'image'] });
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  const url = info.linkUrl || info.srcUrl;
  if (!url) return;
  const ok = await send(url, tab && tab.url);
  note(ok ? 'Sent to DownMan' : 'Could not reach DownMan. Is it running, and is the token correct?');
});

chrome.downloads.onCreated.addListener(async item => {
  const { capture } = await cfg();
  if (!capture || !/^https?:/.test(item.url)) return;
  if (await send(item.url, item.referrer)) {
    chrome.downloads.cancel(item.id, () => chrome.downloads.erase({ id: item.id }));
  }
});
