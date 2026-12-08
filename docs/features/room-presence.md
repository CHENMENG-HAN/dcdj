# 一起聽與房間即時動態（M21 / M23）

> 實作位置：`bot/src/web/hub.ts`、`bot/src/web/roomActivity.ts`、`bot/src/web/listeners.ts`、`web/src/features/player/ListenersView.tsx`、`web/src/lib/roomActivity.ts`

## 資料來源與即時推送

- **免額外 Intent、不落盤**：
  - 聽眾名單結合 `directory.botChannelHumans(guildId)`（Bot 所在語音頻道的真人）與 `GuildHub.viewerIds(guildId)`（開啟該伺服器 SSE 連線的使用者），標示 `dj` 與 `inWeb`。
  - 語音頻道名稱直接由既有語音快取讀取（`botChannelName`）。
  - 房間動態由 `GuildHub` 內的純記憶體環形緩衝（`RoomActivityStore`）保存每伺服器最新 **20 筆**，Bot 離開語音頻道時清空。
- **低成本 SSE 事件**：
  - 成員進出語音、DJ 設定變更或 SSE 連線增減時，只推送 `listeners` 事件；新動態只推送 `activity` 事件，不觸發多餘的 gRPC `GetQueue`。
  - 動態事件以結構化資料傳遞（`kind`、`actor`、`title`、`count`、`placement`、`restarted`），由前端依當前語言即時組句。

## 動態納入範圍與隱私去重

- **納入**：成員進出 Bot 語音頻道、點歌／插播／立即播放（網頁與 Discord）、跳過與上一首、收藏目前播放曲目。
- **排除**：進度條 seek、暫停／繼續、清空、隨機、循環、自動播放切換。
- **收藏動態隱私與去重**：
  - 僅在新增收藏、使用者偏好 `shareLikeActivity !== false`（個人設定預設開啟）、該使用者正位於 Bot 語音頻道內、且收藏曲目與目前播放曲目的 `trackKey` 一致時才廣播。
  - 同一曲目對同一使用者只廣播一次（防止反覆切換愛心洗版），不暴露其他私人收藏。

## 前端呈現要點

- **全螢幕**：頂部中央顯示房間膠囊（語音頻道名 + 最多 4 個重疊頭像與 `+N`，點歌者帶強調色環，動態觸發時柔和脈動）；左下角顯示他人的低調浮動動態條（最多 2 則，約 3.8 秒淡出，不發 Toast）；右側「聽眾」分頁（快捷鍵 `U`）列出語音頻道標頭、聽眾名單與完整 20 筆紀錄（含自己的操作）。
- **底部播放列**：有歌曲且有聽眾時顯示重疊頭像堆疊，點擊直接開全螢幕並切至「聽眾」分頁；主畫面僅脈動不彈字，懸停／聚焦顯示聽眾與最新一筆動態。
- 尊重 `prefers-reduced-motion: reduce`（停用脈動與位移）。
