import { DatabaseSync } from 'node:sqlite';
import { randomBytes } from 'node:crypto';

const sceneName = '名前を入れて下さい';
const senior = 'あ･た･し♪';
const scene = [
  [sceneName, 'そうですか', 'navy'],
  [senior, 'うん', 'orange'],
  [sceneName, '急にこんな話しをしてすみませんでした', 'navy'],
  [senior, 'ごめんねー、さすがに時間と距離は、動かせないもんねー', 'orange'],
  [sceneName, 'いいえ、そういう事情なら、仕方ないです', 'navy'],
  [senior, 'かわいい後輩の頼みだもん、なんとかしたいけどねー', 'orange']
];

export class RoomError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function choice(value, choices) {
  if (!choices.includes(value)) throw new RoomError(400, '表示設定を確認して下さい。');
  return value;
}
function field(value, max, message) {
  if (typeof value !== 'string' || !value.trim() || [...value.trim()].length > max ||
      /[\u0000-\u001f\u007f]/u.test(value)) throw new RoomError(400, message);
  return value.trim();
}

export class Room {
  constructor(file, { seed = true, now = Date.now } = {}) {
    this.db = new DatabaseSync(file);
    this.now = now;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS sessions (
        token TEXT PRIMARY KEY, name TEXT NOT NULL, state TEXT NOT NULL, seen INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT, kind TEXT NOT NULL, name TEXT NOT NULL,
        body TEXT NOT NULL, color TEXT NOT NULL, size TEXT NOT NULL, style TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS receipts (
        token TEXT NOT NULL, request TEXT NOT NULL, PRIMARY KEY(token, request)
      );
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY);
      CREATE INDEX IF NOT EXISTS stale ON sessions(seen);
    `);
    this.insert = this.db.prepare('INSERT INTO messages(kind,name,body,color,size,style) VALUES(?,?,?,?,?,?)');
    this.transaction(() => {
      // Older sessions used the input prompt as a nickname, including on entry.
      this.db.prepare(`UPDATE sessions SET name='', state=CASE WHEN state='member' THEN 'viewer' ELSE state END
        WHERE name=?`).run(sceneName);
      if (!this.db.prepare("INSERT OR IGNORE INTO meta VALUES ('initialized')").run().changes) return;
      if (seed) for (const [name, body, color] of scene) this.insert.run('speech', name, body, color, 'medium', 'normal');
    });
  }

  transaction(callback) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = callback();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  notice(body) {
    this.insert.run('notice', '', body, 'ink', 'medium', 'normal');
  }

  session(cookie) {
    const now = this.now();
    for (const row of this.db.prepare("SELECT name FROM sessions WHERE seen <= ? AND state = 'member'").all(now - 120000)) {
      this.notice(row.name + 'さんがログアウトしました');
    }
    this.db.prepare('DELETE FROM receipts WHERE token IN (SELECT token FROM sessions WHERE seen <= ?)').run(now - 120000);
    this.db.prepare('DELETE FROM sessions WHERE seen <= ?').run(now - 120000);
    let user = this.db.prepare('SELECT * FROM sessions WHERE token = ?').get(cookie || '');
    if (!user) {
      user = { token: randomBytes(32).toString('hex'), name: '', state: 'viewer' };
      this.db.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(user.token, user.name, user.state, now);
    } else {
      this.db.prepare('UPDATE sessions SET seen = ? WHERE token = ?').run(now, user.token);
    }
    return user;
  }

  presence(user) {
    const counts = this.db.prepare(`SELECT COUNT(*) FILTER (WHERE state='member') AS members,
      COUNT(*) FILTER (WHERE state='viewer') AS viewers FROM sessions`).get();
    return { ...counts, user: { name: user.name, state: user.state } };
  }

  enter(user, input) {
    const name = field(input, 32, '名前を1〜32文字で入力して下さい。');
    if (name === sceneName) throw new RoomError(400, '名前を入力して下さい。');
    if (user.state === 'member') {
      if (name === user.name) return;
      throw new RoomError(409, '名前を変更するには一度退室して下さい。');
    }
    if (this.db.prepare("SELECT 1 FROM sessions WHERE state='member' AND name=? AND token<>?").get(name, user.token)) {
      throw new RoomError(409, 'その名前は使用中です。別の名前を入力して下さい。');
    }
    this.notice(name + 'さんがログインしました');
    this.db.prepare("UPDATE sessions SET state='member', name=? WHERE token=?").run(name, user.token);
    Object.assign(user, { state: 'member', name });
  }

  changeState(user, state) {
    if (user.state === 'member') this.notice(user.name + 'さんがログアウトしました');
    this.db.prepare('UPDATE sessions SET state=? WHERE token=?').run(state, user.token);
    user.state = state;
  }

  post(user, data) {
    const request = field(data.request, 64, '送信番号を確認して下さい。');
    if (this.db.prepare('SELECT 1 FROM receipts WHERE token=? AND request=?').get(user.token, request)) return;
    const body = field(data.body, 500, '発言を1〜500文字で入力して下さい。');
    const color = choice(data.color, ['navy', 'orange', 'green', 'pink', 'ink', 'purple']);
    const size = choice(data.size, ['small', 'medium', 'large']);
    const style = choice(data.style, ['normal', 'bold', 'italic', 'underline']);
    this.enter(user, data.name);
    this.insert.run('speech', user.name, body, color, size, style);
    this.db.prepare('INSERT INTO receipts VALUES(?,?)').run(user.token, request);
  }

  messages(limit, notices = true, before = Number.MAX_SAFE_INTEGER) {
    return this.db.prepare(`SELECT * FROM messages WHERE id < ? AND (kind='speech' OR ?)
      ORDER BY id DESC LIMIT ?`).all(before, Number(notices), limit);
  }
}
