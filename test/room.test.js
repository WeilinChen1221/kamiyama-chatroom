import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Room } from '../server/room.js';
import { createChatServer } from '../server/main.js';

const draft = { name: '千反田', body: 'こんにちは', color: 'green', size: 'large', style: 'bold', request: 'first' };

async function fixture(t) {
  let now = 1000;
  const room = new Room(':memory:', { seed: false, now: () => now });
  const server = createChatServer(room, 'test-only');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  t.after(async () => { await new Promise(resolve => server.close(resolve)); room.db.close(); });
  function browser() {
    let cookie = '';
    return async (path, data, options = {}) => {
      const result = await fetch(base + '/api/' + path, {
        method: data ? 'POST' : 'GET',
        headers: { cookie, 'Content-Type': 'application/json', ...options },
        body: data ? JSON.stringify(data) : undefined
      });
      cookie = result.headers.get('set-cookie')?.split(';')[0] ?? cookie;
      return { status: result.status, ...await result.json() };
    };
  }
  return { base, browser, advance: ms => now += ms };
}

test('the room serves its screen texture and local typefaces', async t => {
  const { base } = await fixture(t);
  const page = await fetch(base);
  assert.equal(page.status, 200);
  const html = await page.text();
  const css = await (await fetch(base + '/style.css')).text();
  for (const face of ['Menu', 'UI', 'Text']) {
    const path = '/fonts/Kamiyama' + face + '.woff2';
    assert.ok(html.includes('href="' + path + '"'));
    assert.ok(css.includes(path));
    const font = await fetch(base + path);
    assert.equal(font.headers.get('content-type'), 'font/woff2');
    assert.equal(Buffer.from(await font.arrayBuffer()).toString('ascii', 0, 4), 'wOF2');
  }
  for (const [path, type] of [['/screen.png', 'image/png'], ['/fonts/DotGothic16-Regular.ttf', 'font/ttf']]) {
    assert.ok(css.includes(path));
    const response = await fetch(base + path, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), type);
  }
});

test('separate viewers, first speech, retry, name collision and departure', async t => {
  const { browser } = await fixture(t);
  const a = browser();
  const b = browser();
  assert.equal((await a('room')).viewers, 1);
  assert.equal((await b('room')).viewers, 2);
  const posted = await a('messages', draft);
  assert.deepEqual([posted.members, posted.viewers], [1,1]);
  await a('messages', draft);
  const log = (await b('room')).messages;
  assert.deepEqual(log.map(m => m.kind), ['speech', 'notice']);
  assert.deepEqual([log[0].color, log[0].size, log[0].style], ['green','large','bold']);
  assert.equal((await b('enter', { name: draft.name })).status, 409);
  const left = await a('leave', {});
  assert.deepEqual([left.members, left.viewers], [0,1]);
  await a('leave', {});
  assert.equal((await b('room')).messages.length, 3);
  assert.equal((await b('room?notices=0')).messages.length, 1);
  assert.equal((await b('enter', { name: draft.name })).members, 1);
  assert.equal((await b('watch', {})).viewers, 1);
});

test('the name prompt belongs to the form and a nickname lasts until departure', async t => {
  const { browser } = await fixture(t);
  const guest = browser();
  assert.deepEqual((await guest('room')).user, { name: '', state: 'viewer' });
  for (const name of ['', '  ', '名前を入れて下さい']) {
    assert.equal((await guest('enter', { name })).status, 400);
    assert.equal((await guest('messages', { ...draft, name })).status, 400);
  }
  assert.equal((await guest('room')).messages.length, 0);
  await guest('messages', { ...draft, name: 'admin' });
  await guest('enter', { name: 'admin' });
  assert.equal((await guest('enter', { name: '折木' })).status, 409);
  assert.equal((await guest('messages', { ...draft, request: 'new' })).status, 409);
  await guest('leave', {});
  await guest('enter', { name: '折木' });
  const log = (await guest('room')).messages.reverse();
  assert.deepEqual(log.map(m => m.body), [
    'adminさんがログインしました', draft.body, 'adminさんがログアウトしました', '折木さんがログインしました'
  ]);
  assert.equal(log[1].name, 'admin');
});

test('expiry records one logout while an active viewer stays online', async t => {
  const { browser, advance } = await fixture(t);
  const a = browser();
  const b = browser();
  await a('enter', { name: '折木' });
  advance(90000);
  await b('room');
  advance(30001);
  const room = await b('room');
  assert.deepEqual([room.members, room.viewers], [0,1]);
  assert.match(room.messages[0].body, /ログアウト/);
  assert.equal((await b('room')).messages.length, 2);
  assert.equal((await a('room')).user.state, 'viewer');
});

test('moderation, validation, row limits and rejected cross-site writes', async t => {
  const { browser } = await fixture(t);
  const a = browser();
  await a('room');
  assert.equal((await a('messages', { ...draft, size: 'bad' })).status, 400);
  assert.equal((await a('messages', draft, { Origin: 'https://outside.example' })).status, 403);
  assert.equal((await a('room')).messages.length, 0);
  for (let i = 0; i < 6; i++) await a('messages', { ...draft, request: String(i), body: '発言 ' + i });
  const messages = (await a('room?limit=5')).messages;
  assert.equal(messages.length, 5);
  assert.equal(messages[0].body, '発言 5');
  assert.equal((await a('admin/messages')).status, 403);
  const target = { id: messages[0].id };
  assert.equal((await a('admin/delete', target)).status, 403);
  const auth = { Authorization: 'Bearer test-only' };
  assert.equal((await a('admin/delete', target, auth)).status, 200);
  assert.equal((await a('admin/delete', target, auth)).status, 404);
  assert.equal((await a('room')).messages[0].body, '発言 4');
  const earlier = await a('admin/messages?before=' + messages[2].id, undefined, auth);
  assert.ok(earlier.messages.every(m => m.id < messages[2].id));
});

test('a reopened database retains live posts and does not reinsert removed scene lines', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'kamiyama-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, 'room.sqlite');
  const first = new Room(file);
  const original = first.messages(10);
  assert.equal(original.length, 6);
  assert.equal(original[2].body, 'ごめんねー、さすがに時間と距離は、動かせないもんねー');
  first.db.prepare('DELETE FROM messages WHERE id=?').run(original[0].id);
  first.transaction(() => first.post(first.session(), draft));
  const legacy = first.session();
  first.db.prepare("UPDATE sessions SET state='member', name=? WHERE token=?").run('名前を入れて下さい', legacy.token);
  first.db.close();
  const second = new Room(file);
  try {
    const migrated = second.session(legacy.token);
    assert.deepEqual(second.presence(migrated).user, { name: '', state: 'viewer' });
    const messages = second.messages(10);
    assert.ok(messages.some(m => m.name === '名前を入れて下さい'));
    assert.equal(messages.length, 7);
    assert.equal(messages[0].body, draft.body);
    assert.ok(messages.every(m => m.id !== original[0].id));
  } finally { second.db.close(); }
});
