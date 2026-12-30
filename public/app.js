const $ = id => document.getElementById(id);
const panel = $('panel');
const storageKey = 'kamiyama.preferences.v1';
const labels = {
  home: '神山高校チャットルーム', leave: '退室', settings: '設定',
  notices: '入室通知', admin: '管理', about: 'About'
};
let me = { name: '', state: 'viewer' };
let previousText = '';
let lastRequest;
let timer;
let timerVersion = 0;
let sequence = 0;
let adminCursor;
let busy = false;
let initialized = false;
let returnFocus;

function readPreferences() {
  try { return JSON.parse(localStorage.getItem(storageKey)) || {}; }
  catch { return {}; }
}
function setOption(id, value) {
  if ([...$(id).options].some(option => option.value === value)) $(id).value = value;
}
const prefs = readPreferences();
for (const key of ['limit', 'interval']) setOption(key, prefs[key]);
$('keep').checked = prefs.keep === true;
if ($('keep').checked) for (const key of ['color','size','style']) setOption(key, prefs[key]);
$('notices').checked = prefs.notices !== false;
function save() {
  const next = { keep: $('keep').checked, notices: $('notices').checked, limit: $('limit').value, interval: $('interval').value };
  if (next.keep) for (const key of ['color','size','style']) next[key] = $(key).value;
  try { localStorage.setItem(storageKey, JSON.stringify(next)); } catch { /* Storage is optional. */ }
}

async function api(path, data, key) {
  const headers = {};
  if (key) headers.Authorization = 'Bearer ' + key;
  if (data) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch('/api/' + path, {
      method: data ? 'POST' : 'GET', headers, body: data ? JSON.stringify(data) : undefined
    });
  } catch {
    throw new Error('接続できません。もう一度お試し下さい。');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || '読み込みに失敗しました。');
  return result;
}
function report(error) {
  $(panel.open ? 'panel-status' : 'feedback').textContent = error.message;
}
function showPresence(data) {
  me = data.user;
  const count = '入室：' + data.members + '人　閲覧：' + data.viewers + '人';
  if ($('presence').textContent !== count) $('presence').textContent = $('home-count').textContent = count;
  const member = me.state === 'member';
  if (member || (!initialized && !$('name').value)) $('name').value = me.name;
  $('name').readOnly = $('entry-name').readOnly = member;
  if (member) $('entry-name').value = me.name;
  $('enter').disabled = member;
  initialized = true;
  $('composer').hidden = me.state === 'left';
  document.querySelector('.room-controls').hidden = me.state === 'left';
  if (me.state === 'left') $('feedback').textContent = '退室しました。ＨＰから再入室できます。';
}
function line(message) {
  return message.kind === 'notice' ? message.body : message.name + '：' + message.body;
}
function draw(messages) {
  const list = $('messages');
  const rows = new Map();
  const limit = Number($('limit').value);
  for (let i = 0; i < limit; i++) {
    const message = messages[i];
    rows.set(message ? String(message.id) : 'blank-' + i, message);
  }
  // IDs stay in descending order. Leave retained rows in place to preserve text selections.
  for (const li of [...list.children]) if (!rows.has(li.dataset.id)) li.remove();
  let cursor = list.firstElementChild;
  for (const [id, message] of rows) {
    if (cursor?.dataset.id === id) {
      cursor = cursor.nextElementSibling;
      continue;
    }
    const li = document.createElement('li');
    li.dataset.id = id;
    if (message) {
      li.classList.add(message.color, message.size, message.style);
      li.textContent = line(message);
    } else {
      li.setAttribute('aria-hidden', 'true');
    }
    list.insertBefore(li, cursor);
  }
}
async function refresh(full = true) {
  const ticket = ++sequence;
  const query = 'room?limit=' + $('limit').value + '&notices=' + Number($('notices').checked);
  const data = await api(full ? query : 'presence');
  if (ticket !== sequence) return;
  showPresence(data);
  if (data.messages) draw(data.messages);
  if (me.state !== 'left') $('feedback').textContent = '';
}

// Keep the viewing count alive even when automatic log updates are turned off.
function schedule() {
  const version = ++timerVersion;
  clearTimeout(timer);
  const seconds = Number($('interval').value);
  const deadline = seconds ? Date.now() + seconds * 1000 : Infinity;
  function tick() {
    timer = setTimeout(async () => {
      const due = Date.now() >= deadline;
      try { if (!busy) await refresh(due); } catch (error) { report(error); }
      if (version !== timerVersion) return;
      if (due) schedule(); else tick();
    }, Math.min(25000, Math.max(0, deadline - Date.now())));
  }
  tick();
}
async function action(work) {
  if (busy) return;
  busy = true;
  ++timerVersion;
  clearTimeout(timer);
  ++sequence;
  try {
    $('feedback').textContent = $('panel-status').textContent = '';
    await work();
  } catch (error) { report(error); }
  finally { busy = false; schedule(); }
}

$('composer').addEventListener('submit', event => {
  event.preventDefault();
  action(async () => {
    const body = $('speech').value;
    if (body.trim()) {
      const payload = { body, name: $('name').value, color: $('color').value, size: $('size').value, style: $('style').value };
      const signature = JSON.stringify(payload);
      if (signature !== lastRequest?.signature) {
        const bytes = crypto.getRandomValues(new Uint8Array(16));
        lastRequest = { signature, id: Array.from(bytes, byte => byte.toString(16).padStart(2,'0')).join('') };
      }
      await api('messages', { ...payload, request: lastRequest.id });
      lastRequest = undefined;
      previousText = body;
      if ($('speech').value === body) $('speech').value = '';
    }
    await refresh();
    $('speech').focus();
  });
});
$('reset').onclick = () => {
  if ($('speech').value) previousText = $('speech').value;
  $('speech').value = '';
  $('speech').focus();
};
$('restore').onclick = () => {
  const current = $('speech').value;
  $('speech').value = previousText;
  previousText = current;
  $('speech').focus();
};
$('color').className = $('color').value;
for (const id of ['color','size','style','keep','limit','interval','notices']) {
  $(id).onchange = () => {
    $('color').className = $('color').value;
    save();
    if (['limit','notices'].includes(id)) refresh().catch(report);
    if (id === 'interval') schedule();
  };
}
for (const id of ['limit','interval']) {
  $('settings-' + id).replaceChildren(...[...$(id).options].map(option => option.cloneNode(true)));
}
$('settings-form').onsubmit = event => {
  event.preventDefault();
  action(async () => {
    for (const id of ['limit','interval']) $(id).value = $('settings-' + id).value;
    save();
    panel.close();
    await refresh();
  });
};
function openPanel(page, opener) {
  if (!Object.hasOwn(labels, page)) return;
  returnFocus = opener;
  $('panel-title').textContent = labels[page];
  $('panel-status').textContent = '';
  for (const section of panel.querySelectorAll('[data-page]')) section.hidden = section.dataset.page !== page;
  $('entry-name').value = $('name').value;
  for (const id of ['limit','interval']) $('settings-' + id).value = $(id).value;
  panel.showModal();
  const focus = { admin: 'admin-key', home: 'entry-name', settings: 'settings-limit', notices: 'notices' };
  $(focus[page] || 'close').focus();
}
for (const link of document.querySelectorAll('nav a[href^="#"]')) {
  link.onclick = event => { event.preventDefault(); openPanel(link.hash.slice(1), link); };
}
$('close').onclick = () => panel.close();
for (const button of panel.querySelectorAll('[data-close]')) button.onclick = () => panel.close();
panel.addEventListener('close', () => {
  $('admin-key').value = '';
  $('moderation').hidden = true;
  $('admin-form').hidden = false;
  $('admin-log').replaceChildren();
  returnFocus?.focus();
});
async function changeState(path, data = {}) {
  await api(path, data);
  if (data.name) $('name').value = data.name;
  panel.close();
  await refresh();
}
$('entry-form').onsubmit = event => {
  event.preventDefault();
  action(() => changeState('enter', { name: $('entry-name').value }));
};
$('watch').onclick = () => action(() => changeState('watch'));
$('leave').onclick = () => action(() => changeState('leave'));

async function loadAdmin(before) {
  const key = $('admin-key').value;
  const query = before ? '?before=' + before : '';
  const result = await api('admin/messages' + query, undefined, key);
  if (!panel.open || key !== $('admin-key').value) return;
  const rows = result.messages.slice(0,20);
  $('admin-log').replaceChildren(...rows.map(message => {
    const li = document.createElement('li');
    li.append(line(message));
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '削除';
    button.onclick = () => {
      if (window.confirm('この発言を削除しますか？')) action(async () => {
        await api('admin/delete', { id: message.id }, key);
        await loadAdmin(before);
        await refresh();
      });
    };
    li.append(button);
    return li;
  }));
  $('panel-status').textContent = rows.length ? '' : '発言はありません。';
  $('moderation').hidden = false;
  $('admin-form').hidden = true;
  $('older').hidden = result.messages.length <= 20;
  adminCursor = rows.at(-1)?.id;
}
$('admin-form').onsubmit = event => { event.preventDefault(); action(() => loadAdmin()); };
$('older').onclick = () => action(() => loadAdmin(adminCursor));

function applyLayout() {
  const compact = new URLSearchParams(location.search).get('mobile') === '1';
  document.documentElement.classList.toggle('compact', compact);
  $('mobile-link').textContent = compact ? 'ＰＣ版' : 'モバイル';
  $('mobile-link').href = compact ? '/' : '?mobile=1';
}
$('mobile-link').onclick = event => {
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  history.pushState(null, '', $('mobile-link').href);
  applyLayout();
};
window.addEventListener('popstate', applyLayout);
applyLayout();
await action(() => refresh());
