# dcdj 系統架構

> 本文件記錄 dcdj 的服務切分、跨服務契約、資料層總覽與核心不變量。
> **程式碼為詳細欄位的唯一真相**（API schema 見 `bot/src/web/server.ts`、資料庫表結構見 `bot/src/database.ts`、gRPC 契約見 `proto/music.proto`），本文件只記錄高階結構與關鍵設計理由。

## 1. 服務拓撲

```
Discord ◄── Gateway ──► bot (Node 22+ / TypeScript)
                           ├── discord.js（斜線指令、Now Playing 按鈕、語音狀態轉送）
                           ├── Fastify Web API + SSE + 靜態前端（web/dist）
                           ├── SQLite（better-sqlite3，WAL 模式）
                           └── gRPC client（Bearer token，僅內網）
                                 ▼
                        music-server (Rust / tonic + Songbird + yt-dlp)
                           ├── 記憶體內佇列、播放狀態與音訊管線
                           ├── yt-dlp 搜尋／解析／字幕讀取
                           └── Discord 語音連線（含 DAVE 端對端加密）
```

### 職責邊界

- **`music-server/`（無狀態音訊引擎）**：
  - 持有各伺服器的語音連線、記憶體內佇列與播放狀態（Lavalink 模式），不讀寫資料庫。
  - 重啟後佇列與語音連線會清空；由 `bot` 的 `saved_queue` 快照負責自動或手動還原。
  - YouTube 要求「確認不是機器人」時進入 15 分鐘冷卻：期間不再呼叫 yt-dlp（快取與已有 info 的曲目照常），失敗的曲目留在佇列最前並停止播放，以 `TrackError.message = "youtube is temporarily blocking this server"` 通知 `bot`，不會一路跳歌清空佇列。
  - 選填的 YouTube cookie（`MUSIC_YTDLP_COOKIES`，唯讀掛載的 `cookies/`）套用在每一次 yt-dlp 呼叫：每次用一份 0600 臨時複本，結束即刪、不寫回；檔案讀不到時警告並不帶 cookie。
  - 只提供通用能力給上層功能使用，不為單一功能另開播放路徑：`Warm`（背景預熱 yt-dlp info，電台開場曲用）、`Prepare`（前景解析並回報可否播放，猜歌用）共用 4 小時的 info 快取。
  - 串流格式為 `bestaudio/best[height<=480]/best`：沒有純音訊格式時（YouTube「SABR-only」實驗，帶 cookie 的帳號常見）退回影音格式；只有已存 info 確認有純音訊時才直接交給 Songbird，否則一律經 ffmpeg（`-vn`）取出音訊。
- **`bot/`（Discord Gateway + Web 後端 + 持久化）**：
  - 擁有 SQLite 資料庫與所有業務規則（權限、DJ 模式、設定、歌單、收藏、歷史、排行、歌詞快取），以及電台（`bot/src/radio/`）與猜歌（`bot/src/quiz/`）的遊戲／播放邏輯。
  - 內嵌 Fastify 伺服器提供 `/api/*`、`/auth/*`、`/api/g/:id/events`（SSE）與編譯後的前端靜態檔。
  - 未設定 `DISCORD_CLIENT_SECRET` 時不啟動網頁控制台，Discord Bot 仍獨立運作。
- **`web/`（React 19 SPA 控制台）**：
  - 純前端應用，設計系統與元件規範見 [`web/DESIGN.md`](../web/DESIGN.md)。
  - 透過 `bot` 的 `npm run dev:fake` 可在不連 Discord 與 `music-server` 的情況下完整開發與執行 Playwright E2E。

## 2. 跨服務契約與即時通訊

- **gRPC 契約（`proto/music.proto`）**：
  - `music-server`、`bot/src/musicClient.ts` 與 `bot/src/proto.test.ts` 必須保持同步（由 `bot` 單元測試強制檢查）。
  - `bot` 啟動與偵測到 `music-server` 重啟時，會重新推送實例上限（`SetLimits`）與各伺服器的 `loudnorm` 設定。
- **Web API 與 SSE（`bot/src/web/`）**：
  - 認證：Discord OAuth2（僅 `identify` scope + PKCE + 一次性 `state`），讀取身分後立即撤銷 Discord access token，僅使用簽章 `httpOnly` Cookie。
  - 即時推播（`bot/src/web/hub.ts`）：每個伺服器透過 SSE 推播 `state`（播放狀態與存取權）、`tick`（進度校正）、`access`（語音／DJ 權限變更）、`listeners`（聽眾名單）、`activity`（房間動態）、`quiz`（猜歌公開狀態，揭曉前不含正解）與 `notice`（通知）。
  - 權限在每次請求與事件時即時對照 Discord 語音與成員狀態，不依賴靜態 token 快取。

## 3. SQLite 資料層總覽（`bot/src/database.ts`）

以 `PRAGMA user_version` 管理順序遷移（目前 schema 見 `bot/src/database.ts`），資料表依職責分組：

| 群組 | 資料表 | 用途 |
|---|---|---|
| 播放與還原 | `history`、`saved_queue` | 每伺服器最近 1000 筆播放歷史；閒置或 `music-server` 重啟時的 24 小時可還原快照 |
| 排行榜統計 | `plays` | 長期有效播放計次（詳見 [`docs/features/charts-and-history.md`](features/charts-and-history.md)） |
| 三層設定 | `user_prefs`、`guild_settings`、`instance_settings` | 個人跨裝置偏好、伺服器設定（DJ / Autoplay / 音量 / 閒置 / loudnorm / 點歌者排行）、部署者上限與預設值 |
| 歌單與收藏 | `playlists`、`playlist_tracks`、`playlist_shares`、`user_favorites`、`favorite_shares` | 跨伺服器個人歌單、喜歡的歌曲與伺服器公開分享（詳見 [`docs/features/playlists-and-favorites.md`](features/playlists-and-favorites.md)） |
| 電台 | `radio_pool`、`radio_pool_meta`、`radio_blacklist` | 各電台的歌曲池與重建時間、壞歌暫時黑名單（詳見 [`docs/features/radio.md`](features/radio.md)） |
| 猜歌戰績 | `quiz_player_stats` | 每伺服器 × 每使用者的長期猜歌戰績（詳見 [`docs/features/quiz.md`](features/quiz.md)） |
| 猜歌出題紀錄 | `quiz_played` | 每伺服器最近出過的正解（網址與歌名＋歌手鍵），新局先出沒出過的歌（詳見 [`docs/features/quiz.md`](features/quiz.md)「不重複」） |
| 歌詞快取 | `lyrics_cache`、`youtube_subtitles_cache` | LRCLIB 與 YouTube 人工字幕共用快取，含錯誤回報標記（詳見 [`docs/features/lyrics.md`](features/lyrics.md)） |

> 房間動態（`RoomActivityStore`）為**純記憶體環形緩衝**，不寫入 SQLite。

## 4. 核心權限與播放規則

- **三層設定**：
  1. **個人偏好**（`user_prefs`）：主題、語言、全螢幕面板預設、背景特效、首頁區塊排序／隱藏、收藏動態分享開關。
  2. **伺服器設定**（`guild_settings`）：需 Discord「管理伺服器」權限修改。
  3. **系統設定**（`instance_settings`）：僅 `.env` 的 `OWNER_IDS` 可存取；機密（token / secret）只存 `.env`，永不出現在 API 或資料庫。
- **DJ 模式**（`bot/src/dj.ts`、`web/src/lib/requester.ts`）：
  - 僅在開啟 DJ 模式**且**指定了 DJ 身分組時生效。
  - DJ 判定：擁有該身分組、有「管理伺服器」權限、或是 Bot 所在語音頻道內唯一的真人。
  - 非 DJ 可在佇列尾端加歌、暫停／繼續、上一首，以及操作**自己點的歌**或**自動播放加的歌**；其餘破壞性與全域控制皆限制為 DJ。
- **自動播放（Autoplay）**（`bot/src/autoplay.ts`）：
  - 佇列即將空時從 YouTube Mix（`Related` RPC）挑一首未在最近 50 筆歷史或現有佇列中的歌曲補入尾端，點播者標記為 `autoplay`。
  - 單曲／佇列循環開啟時不補歌；使用者主動清空或停止後暫停補歌直到下次點歌。

## 5. 安全與不變量

- **嚴格 CSP**：`script-src 'self'`、`style-src 'self'`，禁止內嵌腳本與內嵌樣式；防閃白腳本為外部靜態檔 `web/public/theme-init.js`。
- **封面同源代理**：所有曲目封面必須經 `/api/cover`（白名單主機、禁止轉址、只收點陣圖、大小與逾時上限），瀏覽器不直連外部圖片網址；支援 `size=large` 供全螢幕與預覽使用。
- **輸入與來源驗證**：所有變更狀態的 Web API 皆檢查與 `PUBLIC_URL` 一致的 `Origin`，並對 JSON body 採嚴格型別與未知欄位拒絕（不做隱式轉型）。
- **對外請求**：yt-dlp 一律停用 generic extractor，只處理有專屬 extractor 的網站，避免使用者貼的網址被拿來探測內網（SSRF）；`X-Forwarded-For` 只信任最近 `TRUST_PROXY` 層代理。
- **日誌與隱私**：不記錄 Cookie、授權碼、token 或敏感查詢參數；非伺服器成員對 `/api/g/:id/*` 一律回 404 防止成員探測。
- **雙語 i18n**：`bot` 與 `web` 均支援 `en` 與 `zh-TW`，新增面向使用者的文字必須雙邊同步補齊。

## 6. 專題功能文件

- [同步歌詞與 YouTube 字幕](features/lyrics.md)
- [歌單、公開分享與個人收藏](features/playlists-and-favorites.md)
- [一起聽與房間即時動態](features/room-presence.md)
- [播放歷史、排行榜與首頁區塊](features/charts-and-history.md)
- [電台](features/radio.md)
- [猜歌](features/quiz.md)
