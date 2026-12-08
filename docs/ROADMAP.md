# dcdj Roadmap

> 產品目標：做成開源、任何人都能自行部署的 Discord 音樂機器人。網頁控制台是主要介面，Discord 指令只補基本需求。
> 優先順序：**聽歌體驗 > 網頁控制台 > 社交協作 > 維運**。
> 系統架構見 [`ARCHITECTURE.md`](ARCHITECTURE.md)，前端設計系統見 [`web/DESIGN.md`](../web/DESIGN.md)。

## 產品核心決策

- **語言**：網頁與 Discord 皆支援 `en` 與 `zh-TW`。
- **部署**：透過 GHCR image + `docker-compose.yml` + `.env` + 文件，不做設定精靈；授權採 MIT。
- **持久化**：SQLite 由 `bot` 擁有並掛 Docker volume，`music-server` 維持無狀態。
- **權限**：預設與 Bot 同語音頻道即可控制，伺服器可選配 DJ 身分組限制破壞性操作。
- **可選整合**：Spotify 連結（metadata 轉 YouTube 搜尋）與 yt-dlp cookies 皆為可選。
- **Discord 指令界線**：新增指令僅限基本操作（`/previous`、`/clear`、`/play next:true`、`/playlist play`）；歌單管理、設定、歷史與排行只在網頁。

## 規劃中

| # | 名稱 | 目標內容 | 依賴 |
|---|---|---|---|
| M13 | 差異更新 | SSE 由完整 `state` 改為增量差異推送（原 M5c） | — |
| M25c | 猜歌（派對多模式） | 綜藝大亂鬥（Party Mix 隨機事件＋抽卡橫幅）、生存淘汰戰（3 顆愛心）、紅藍組隊對抗、漸進線索、歌詞填空題、開局預設卡與大廳免解散改設定 | M25b |
| M25d | 猜歌（即時社交） | 浮動表情反應（含觀戰者）、即時高光播報條、Discord 結算摘要升級 | M25c |

實作順序：M25c → M25d → M13。新的功能提案或想法請開 feature request issue。

## 已完成

| # | 名稱 | 摘要 | 專題文件 |
|---|---|---|---|
| M6 | i18n 基礎 | 網頁與 Discord 雙語（`en` / `zh-TW`） | — |
| M7 | 播放基本功 | 插播 / 立即播放 / 清空佇列附復原；解析提速；Spotify 連結延遲比對 | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| M8 | 儲存與歷史 | SQLite 遷移、每伺服器 1000 筆歷史、Spotify 式上一首、佇列快照還原 | [`charts-and-history.md`](features/charts-and-history.md) |
| M9 | 三層設定 | 個人 / 伺服器 / 系統設定頁、DJ 模式、Autoplay（YouTube Mix）、loudnorm | [`ARCHITECTURE.md`](ARCHITECTURE.md) |
| M10 | 歌單 | 跨伺服器個人歌單、拖曳排序、佇列存歌單、URL 匯入、`/playlist play` | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M11 | 同步歌詞 | LRCLIB 同步歌詞代抓、比對與 SQLite 快取 | [`lyrics.md`](features/lyrics.md) |
| M12 | 開源發布 | MIT 授權、GHCR 多架構 image 與 tag 發布流程、設定檢查（`check-config`）、英文自架文件、`CONTRIBUTING.md`、`SECURITY.md`、issue 範本 | [`docs/README.md`](README.md) |
| M14 | 公開歌單與首頁 | 指定伺服器公開歌單（唯讀檢視／播放／複製）與首頁卡片列 | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M15 | 伺服器排行榜 | 獨立 `plays` 表（30 秒或過半計次）、歌曲／點歌者排行、本週熱門 | [`charts-and-history.md`](features/charts-and-history.md) |
| M17 | 全螢幕特效 | 封面五色 k-means 取色、六種背景風格、自動對比遮罩 | [`web/DESIGN.md`](../web/DESIGN.md) |
| M18 | 個人收藏 | 跨伺服器「喜歡的歌曲」、全站一鍵愛心、公開分享與復原 | [`playlists-and-favorites.md`](features/playlists-and-favorites.md) |
| M19 | 首頁區塊自訂排序 | 拖曳與鍵盤調整首頁區塊順序、隱藏個別區塊、跨裝置同步 | [`charts-and-history.md`](features/charts-and-history.md) |
| M20 | 歌詞進階 | YouTube 人工字幕（CC）自動補位、多語系來源切換與錯誤回報 | [`lyrics.md`](features/lyrics.md) |
| M21 | 一起聽 | 全螢幕「聽眾」分頁與即時在線聽眾名單（DJ / 網頁中標示） | [`room-presence.md`](features/room-presence.md) |
| M23 | 房間在場與即時動態 | 全螢幕房間膠囊、左下角浮動動態條、播放列頭像堆疊與 20 筆房間動態 | [`room-presence.md`](features/room-presence.md) |
| M24 | 電台（重做） | 7 個內建類別台（靜態 `stations.json`）、虛擬尾巴播放模型、SQLite 電台池與開場曲預熱、預取補強與壞歌快速跳過（取代已移除的 M16） | [`radio.md`](features/radio.md) |
| M25a | 猜歌（核心） | 四選一核心迴圈、伺服器計時與速度／連對計分、大廳預先解析與備用歌、副歌以歌詞定位、揭曉動畫與結算、防劇透、長期戰績；music-server 起播位置／跳過靜音／`Prepare` RPC | [`quiz.md`](features/quiz.md) |
| M25b | 猜歌（題型＋沉浸劇院） | 獨立「猜歌名／猜歌手」題型、全視窗猜歌劇院（`QuizTheater`）、Web Audio UI 音效、結算亮點與「存成歌單」；道具與出題者模式僅保留於 bot 端，網頁不提供 | [`quiz.md`](features/quiz.md) |

編號有缺屬正常：M0–M5 為開源前的早期里程碑（核心播放與網頁控制台初版），M16／M22 為已移除的舊版電台與猜歌（由 M24／M25 重做取代），表中只列現行功能。

## 不做或延後

- 投票跳過、歌單協作編輯、EQ / 濾鏡、音訊視覺化、直播、設定精靈。
- 猜歌道具（加倍／刪去／護盾／偷看分布）與出題者模式：bot 端 API 與計分仍保留，網頁在劇院重構後不提供。
- 猜歌終局逆轉、極限前奏、賽後分數走勢圖、每題回顧明細與派對稱號（劇院結算只顯示最快答對／最長連對／全對三項亮點）。
