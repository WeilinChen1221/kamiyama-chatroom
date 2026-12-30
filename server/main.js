import { createServer } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Room, RoomError } from './room.js';

const publicDir = fileURLToPath(new URL('../public/', import.meta.url));
const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/screen.png', ['screen.png', 'image/png']],
  ['/fonts/KamiyamaMenu.woff2', ['fonts/KamiyamaMenu.woff2', 'font/woff2']],
  ['/fonts/KamiyamaUI.woff2', ['fonts/KamiyamaUI.woff2', 'font/woff2']],
  ['/fonts/KamiyamaText.woff2', ['fonts/KamiyamaText.woff2', 'font/woff2']],
  ['/fonts/DotGothic16-Regular.ttf', ['fonts/DotGothic16-Regular.ttf', 'font/ttf']],
  ['/fonts/OFL.txt', ['fonts/OFL.txt', 'text/plain; charset=utf-8']]
]);
const postPaths = new Set(['/api/messages', '/api/enter', '/api/leave', '/api/watch', '/api/admin/delete']);

async function parseBody(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') throw new RoomError(415, 'JSON形式で送信して下さい。');
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > 8192) throw new RoomError(413, '発言が長すぎます。');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error();
    return data;
  } catch {
    throw new RoomError(400, '入力を確認して下さい。');
  }
}

function authorize(req, key) {
  if (!key) throw new RoomError(503, '管理用パスワードが設定されていません。');
  const digest = text => createHash('sha256').update(text).digest();
  if (!timingSafeEqual(digest(req.headers.authorization || ''), digest('Bearer ' + key))) {
    throw new RoomError(403, '管理用パスワードを確認して下さい。');
  }
}

export function createChatServer(room, adminKey) {
  return createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://localhost');
      if (pathname === '/favicon.ico') return res.writeHead(204).end();
      if (!pathname.startsWith('/api/')) {
        const file = files.get(pathname);
        if (!file) throw new RoomError(404, 'ページが見つかりません。');
        if (!['GET','HEAD'].includes(req.method)) throw new RoomError(405, 'この操作は利用できません。');
        const content = await readFile(resolve(publicDir, file[0]));
        res.setHeader('Content-Type', file[1]);
        res.end(req.method === 'HEAD' ? undefined : content);
        return;
      }
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      const isPost = postPaths.has(pathname);
      if (!isPost && !['/api/room','/api/presence','/api/admin/messages'].includes(pathname)) throw new RoomError(404, '見つかりません。');
      if (req.method !== (isPost ? 'POST' : 'GET')) throw new RoomError(405, 'この操作は利用できません。');
      if (req.headers['sec-fetch-site'] === 'cross-site' ||
          (req.headers.origin && new URL(req.headers.origin).host !== req.headers.host)) throw new RoomError(403, 'このサイト内から操作して下さい。');
      if (pathname.startsWith('/api/admin/')) authorize(req, adminKey);
      const data = isPost ? await parseBody(req) : {};
      if (pathname === '/api/admin/messages') {
        const before = Number(searchParams.get('before') ?? Number.MAX_SAFE_INTEGER);
        if (!Number.isSafeInteger(before) || before < 1) throw new RoomError(400, 'ページ番号が無効です。');
        res.end(JSON.stringify({ messages: room.messages(21, true, before) }));
        return;
      }
      if (pathname === '/api/admin/delete') {
        if (!Number.isSafeInteger(data.id) || data.id < 1) throw new RoomError(400, '発言番号が無効です。');
        const removed = room.db.prepare('DELETE FROM messages WHERE id=?').run(data.id);
        if (!removed.changes) throw new RoomError(404, 'この発言は削除済みです。');
        res.end('{}');
        return;
      }
      const token = req.headers.cookie?.match(/(?:^|;\s*)kamiyama=([a-f0-9]{64})(?:;|$)/)?.[1];
      const result = room.transaction(() => {
        const user = room.session(token);
        if (pathname === '/api/messages') room.post(user, data);
        if (pathname === '/api/enter') room.enter(user, data.name);
        if (pathname === '/api/leave') room.changeState(user, 'left');
        if (pathname === '/api/watch') room.changeState(user, 'viewer');
        const result = room.presence(user);
        if (pathname === '/api/room') {
          const limit = Number(searchParams.get('limit') ?? 10);
          if (![5,10,20,50].includes(limit)) throw new RoomError(400, '行数が無効です。');
          result.messages = room.messages(limit, searchParams.get('notices') !== '0');
        }
        return { token: user.token, result };
      });
      if (token !== result.token) res.setHeader('Set-Cookie', 'kamiyama=' + result.token + '; HttpOnly; SameSite=Strict; Path=/');
      res.end(JSON.stringify(result.result));
    } catch (error) {
      if (!(error instanceof RoomError)) console.error(error);
      res.writeHead(error.status || 500, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: error.status ? error.message : 'サーバーに接続できません。' }));
    }
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const file = resolve(process.env.CHAT_DB || 'data/room.sqlite');
  mkdirSync(dirname(file), { recursive: true });
  const room = new Room(file, { seed: process.env.SEED_SCENE !== '0' });
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const server = createChatServer(room, process.env.CHAT_ADMIN_KEY);
  server.listen(port, host, () => console.log('神山高校チャットルーム  http://' + host + ':' + server.address().port));
}
