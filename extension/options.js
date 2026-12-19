const $ = id => document.getElementById(id);
chrome.storage.local.get({ port: 6860, token: '', capture: false }).then(c => {
  $('token').value = c.token; $('port').value = c.port; $('capture').checked = c.capture;
});
$('save').onclick = async () => {
  const c = { token: $('token').value.trim(), port: +$('port').value || 6860, capture: $('capture').checked };
  await chrome.storage.local.set(c);
  try {
    const r = await fetch(`http://127.0.0.1:${c.port}/ping`, { headers: { 'X-DownMan-Token': c.token } });
    const j = await r.json();
    $('msg').style.color = j.authorized ? '#1fb98f' : '#ef4f6a';
    $('msg').textContent = j.authorized ? 'Connected to DownMan' : 'DownMan found, but the token is wrong';
  } catch {
    $('msg').style.color = '#ef4f6a';
    $('msg').textContent = 'DownMan is not running on that port';
  }
};
