# 同步歌詞與 YouTube 字幕（M11 / M20）

> 實作位置：`bot/src/lyrics/`、`music-server/src/source.rs`（`GetSubtitles`）、`web/src/features/player/LyricsView.tsx`

## 核心設計原則

- **後端代抓、全域共用快取**：所有外部請求（LRCLIB、YouTube timedtext）皆由 `bot` 執行並寫入 SQLite，訪客瀏覽器不直連外部來源，維持嚴格 CSP。
- **寧缺勿濫**：標題清理與比對規則寧可判定找不到，也不顯示錯誤歌曲的歌詞。
- **人工字幕優先**：YouTube 字幕只採用人工上傳的 `subtitles`，**嚴格忽略**自動語音辨識（`automatic_captions`）。
- **可關閉**：`LYRICS_ENABLED=false` 時完全不發起查詢，前端隱藏歌詞分頁。

## 雙來源與自動補位

1. **LRCLIB（主來源）**：
   - 依序嘗試：曲目 metadata（`artist` + `track_name`）→ 標題清理與雙語拆解（`analyzeTitle`）→ `/api/search` 候選篩選（時長 ±3 秒 + 歌名正規化比對）。
   - 背景預抓：收到 `TrackStarted` 時以低優先序預查；若歌曲已跳過且無人等待則提前中止，不浪費配額。遇到 429 / 503 依 `Retry-After` 暫停請求且不寫入快取。
2. **YouTube 內建字幕 CC（第二來源）**：
   - 當 LRCLIB 無 `synced` 歌詞時自動補位。
   - 透過 `music-server` 的 `GetSubtitles` RPC（優先讀既有解析快取，零額外 yt-dlp 成本）取得白名單 timedtext URL，再由 `bot` 下載並解析 `json3` / WebVTT 轉成標準 LRC。
   - 依請求的 `Accept-Language` 自動挑選最合適的語系（例如 `zh-TW` 優先繁中）。

## 快取與錯誤回報

- `lyrics_cache` 與 `youtube_subtitles_cache` 分別快取兩套來源（上限各 20,000 筆，淘汰最舊且保留 `reported`）。
- 找不到（`none`）預設 7 天後重查；若當初只靠標題查詢（尚未拿到完整 metadata）則縮短為 1 小時後重查。
- 使用者按下「歌詞不對」時，僅將**目前來源／語言**標記為 `reported`（永不重查），若仍有其他可用來源會自動切換。

## 前端行為要點

- 位於全螢幕右側面板的「歌詞」分頁（快捷鍵 `Shift+L`），僅在打開分頁時請求並於前端快取。
- 同步歌詞提前量集中常數控制（補償 Discord 語音延遲）；使用者手動捲動後暫停自動跟隨 3 秒並顯示「回到目前位置」。
- 有控制權且符合 DJ 規則時，點擊任一行可直接 `seek` 至該時間點。
- 當可用來源 ≥ 2 時顯示來源／語言切換選單。
