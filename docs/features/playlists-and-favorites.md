# 歌單、公開分享與個人收藏（M10 / M14 / M18）

> 實作位置：`bot/src/playlists.ts`、`bot/src/favorites.ts`、`bot/src/sharedPlaylists.ts`、`web/src/features/playlists/`、`web/src/features/favorites/`

## 資料歸屬與權限邊界

- **跨伺服器個人資產**：自訂歌單（`playlists`）與「喜歡的歌曲」（`user_favorites`）皆屬於**使用者本人**，跨所有伺服器共用。
  - 管理動作（建立、編輯、排序、匯入、收藏／取消收藏、設定公開）只需要登入，**不需要語音頻道控制權或 DJ 權限**。
  - **加入佇列**才需要與 Bot 在同語音頻道並遵守 DJ 規則（DJ 模式下非 DJ 僅可加到佇列尾端）。
- **收藏與自訂歌單的差異**：
  - 喜歡的歌曲獨立存放，不計入 `maxPlaylists` 上限、不可刪除或改名，依收藏時間新到舊排序（不支援手動拖曳排序），容量上限沿用 `maxPlaylistSize`。
  - 自訂歌單以 `url` 去重，支援手動拖曳與 `Ctrl+↑/↓` 排序。

## 公開分享規則

- 歌單（`playlist_shares`）與喜歡的歌曲（`favorite_shares`）預設私密，擁有者可勾選公開到「自己與 Bot 都在的」指定伺服器，沒有全站公開。
- **即時與成員資格檢查**：
  - 公開內容永遠是擁有者的最新版本（非快照）。
  - 讀取時檢查擁有者是否仍為該伺服器成員（10 分鐘成員快取）；離開伺服器後自動隱藏，回來即恢復。
- **他人的公開項目**：
  - 公開的喜歡的歌曲在伺服器清單中以 `fav:<ownerId>` 併入公開歌單檢視。
  - 其他成員可唯讀檢視、加入佇列、或複製一份成自己的獨立歌單（不繼承公開設定）；點進自己公開的項目時導回可編輯的個人頁面。

## 匯入與 Discord 整合

- **一次性匯入**：YouTube 播放清單與 SoundCloud `/sets/` 經 `music-server` 的 `Resolve` RPC；Spotify 專輯／歌單經 `bot` 的 Spotify 模組（存 Spotify URL 與 `searchQuery`，播放時延遲比對 YouTube）。匯入後即為獨立靜態歌單，不同步原來源。Spotify 歌單來自公開 embed 頁，沒有每首歌的封面，而 Web API 已不能一次查多首：`bot` 在背景（`SpotifyCovers`，啟動時與每分鐘一次）逐首查詢歌單與收藏中沒有封面的 Spotify 歌，查到就寫回，查不到的到重啟前不再查，遇到限流等失敗則等下一輪。
- **佇列存成歌單**：有權檢視伺服器的成員即可將目前佇列存為新歌單（不需要播放控制權）。
- **Discord `/playlist play`**：autocomplete 依序顯示「喜歡的歌曲」（若有收藏）→ 自己的歌單 → 該伺服器其他人公開的歌單與公開收藏。
