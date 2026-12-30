# 神山チャットルーム (Kamiyama Chatroom)

A recreation of the Kamiyama High School chatroom from the opening scene of *Hyouka* Episode 8. On first launch, it loads the six complete, readable messages visible at `00:32.532`. Opening the page places you in spectator mode; enter a nickname and post to join the room. Your nickname remains fixed while in the room, and you can choose a new one after leaving. Additional users can join the same room from separate browsers or private windows.

## Getting Started

Requires **Node.js 22.13 or later**. The server, SQLite database, and test suite all rely solely on built-in Node.js modules, and Japanese fonts are bundled with the repository.

```sh
npm start
```

Open [http://localhost:3000](http://localhost:3000) in your browser. Use `npm run dev` during development and `npm test` to run the test suite.

| Environment Variable | Description |
| --- | --- |
| `HOST`, `PORT` | Defaults to `127.0.0.1:3000`. Set `HOST=0.0.0.0` for LAN access so other devices can connect via the host's local IP address. |
| `CHAT_DB` | Path to the SQLite database file (default: `data/room.sqlite`). Existing records persist across restarts. |
| `SEED_SCENE=0` | Starts with an empty room when creating the database for the first time. |
| `CHAT_ADMIN_KEY` | Password for the admin menu (`管理`), set by the server operator. When unset, the admin endpoint is disabled. |

## Features & Controls

- **Post & Reload (`発言・リロード`)**: Sends your message. When the input is empty, refreshes the log instead. `リセット` clears the draft, and `戻す` restores the most recently cleared or sent text.
- **Text Formatting**: `COLOR`, font size (`文字サイズ`), and text decoration (`文字装飾`) are saved per message. Check `文字設定を保持` to persist these preferences across page reloads.
- **Log & Refresh**: `LOG` switches between 5, 10, 20, or 50 displayed lines. `RELORD` configures auto-refresh to 10, 30, 60 seconds, or manual. On desktop, the message log scrolls independently so reading and refreshing never disturb your draft.
- **Presence & Notices**: `ＨＰ` lets you join with a nickname or switch to spectator mode. `退室` leaves the room. `入室通知` toggles whether system join/leave notices are visible to you.
- **Settings, Mobile & Admin**: `設定` saves log line count and refresh interval. `モバイル` switches to a compact layout for the same room. `管理` (when `CHAT_ADMIN_KEY` is configured) allows paginated browsing and per-message deletion after password verification.
