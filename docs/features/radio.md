# 電台（M24）

> 重做版，取代 2026-12-01 移除的 M16 電台。實作位置：`music-server/src/{player,source}.rs`、`bot/stations.json`、`bot/src/radio/`（`radio.ts` 播放與背景工作、`store.ts` SQLite、`stations.ts` 設定檔）、`web/src/ui/{RadioCard,RadioMenu,StationIcon}.tsx`、`web/src/hooks/useRadioStations.ts`、`web/src/lib/radio.ts`
> API：`GET /api/radio/stations`、`PUT /api/g/:id/radio`（`{ stationId }`）、`DELETE /api/g/:id/radio`；SSE `state.radio = { stationId } | null`。
> 第一優先是**流暢**，其次才是「有趣」與「沉浸」。任何功能若會破壞下方效能預算，就不做。

## 效能預算（驗收標準）

在 Docker 部署環境，每台開台 10 次，P50 必須全數達標：

| 指標 | 預算 | 量測來源 |
|---|---|---|
| 點擊 → 第一個聲音 | ≤ 2 s | bot `radio start` 計時 + music-server `startup_ms` |
| 歌與歌之間靜音 | ≤ 300 ms | music-server `gap_ms` |
| 切台（電台歌 → 新台第一首出聲） | ≤ 2 s | 同「點擊 → 第一個聲音」 |
| 點擊 → UI 回饋 | ≤ 100 ms | 樂觀更新，不等 HTTP / SSE |
| 壞歌被跳過 | ≤ 3 s | music-server `TrackError` 事件時間 |

## 舊版（M16）的教訓

舊版慢在「關鍵路徑上等 yt-dlp」：冷啟動 await 整個播放清單展開、第一首要現場做完整 extraction、切台要等當前曲播完、`moveTrack` 讓預取失效、每次補歌 4 次以上 gRPC 往返。複雜度則來自四種來源（電台／歌單／收藏／他人收藏）、SQLite 持久化電台狀態、站台管理 UI 與多層併發控制。新版逐一移除這些來源。

## 範圍

- **只有內建類別台**：華語流行、J-pop、K-pop、西洋流行、Lo-fi、Chill／爵士、Anime，共 7 台。
- 定義在靜態 JSON 檔（`id`、雙語名稱、2–3 個配色、Phosphor 圖示名、1–2 個 YouTube 播放清單 URL）。**不內建任何播放清單**：repo 只附 `bot/stations.example.json`（7 台的名稱、配色、圖示與佔位來源），部署者複製後填入自己的播放清單，放在 `bot/stations.json` 或以 `RADIO_STATIONS_FILE` 指向它。沒有檔案時電台關閉（網頁隱藏電台區塊）；`RADIO_STATIONS_FILE` 指向的檔案不存在或格式錯誤時 bot 拒絕啟動。**沒有管理 UI**。
- 電台池與黑名單表走一般 migration（M24）。移除 M16／M22（`115507b`）時從清單中段刪掉了 3 筆 migration（舊索引 9、14、15），`Database` 開啟時若偵測到舊的 `radio_stations` 表，會以 `legacyUserVersion` 把 `user_version` 換算回現行編號，並在同一個 transaction 刪除 `radio_stations`、`guild_radio`、`quiz_stats`。
- 只在網頁控制台提供；**不新增 Discord 指令**。
- 不做：歌單／收藏當電台播、調頻器 UI、Discord 播報、DJ 語音串場（TTS）。

## 播放模型：虛擬尾巴

- 電台是每個伺服器的一種**模式**（`state.radio = { stationId } | null`），開啟時暫停 autoplay，關閉後回到伺服器原本的 autoplay 設定。
- 電台歌**不預先塞進佇列**：bot 只在佇列空出來時，把「下一首電台歌」排到佇列最前面（永遠最多 1 首），不再 `moveTrack`。
- 手動點的歌照常進佇列且優先；佇列播完才回到電台。
- 電台歌的 `requested_by` 為 `radio:<電台 id>`（M24 早期的歷史只有 `radio`）：寫入歷史、計入歌曲排行，但**不算點歌者**（與 `autoplay` 相同規則）；網頁的歷史、最近播過與佇列都以台名顯示點歌者。
- **切台**：當前若是電台歌就立刻以新台的開場曲取代（`PLACEMENT_NOW`）；當前若是手動點的歌則不打斷，播完後接新台。
- **結束**：idle leave、手動停止或清空佇列即關閉電台；bot 重啟後**不恢復**電台（電台模式只在記憶體）。
- **權限**：開台／切台／關台與播放、跳過相同（DJ 模式開啟時限 DJ）。

## 抽歌

- **電台池**：bot 啟動時在背景以 `Resolve`（`background: true`）展開每台的播放清單，寫入 SQLite（只存影片 ID、標題、長度、封面）；每 6–12 小時背景更新，失敗沿用舊池。**開台只讀 SQLite，永不在關鍵路徑等 yt-dlp。**
- **建池過濾**：直播、超過 10 分鐘、長度未知、`[Deleted video]` / `[Private video]` 一律剔除。
- **洗牌袋**：每伺服器 × 每台一個記憶體洗牌袋，整袋播完才重洗；同時跳過該伺服器最近 50 筆歷史。
- **兩種失敗**：
  - **準備時就失敗**（還沒開播就在佇列前端被移除，多為地區限制、已刪除、版權封鎖）：默默跳過、黑名單 30 天，**不計入斷路器**。連續超過 5 首時視為外部故障：不再拉黑，下一首等 30 秒再抽，避免掏空電台池或讓 yt-dlp 空轉。
  - **開播後才失敗**：黑名單 7 天，計入斷路器。
- **斷路器**：同一伺服器連續 3 首電台歌開播後失敗（中間沒有任何一首播完或被跳過）時，判定為外部故障，自動關閉該伺服器的電台，第 3 首不列入黑名單。
- **YouTube 封鎖**（`TrackError.message` 為 YouTube 封鎖訊息）：不是歌的問題，直接關閉電台、不拉黑、不再補歌，避免冷卻期間反覆失敗。
- **不打擾**：電台歌的失敗不發網頁通知、也不在 Discord 發「無法播放」訊息。
- **來源變更**：電台池記錄建池時的播放清單；`stations.json` 換了來源時，下一次背景檢查（≤ 5 分鐘）就重建，並清掉舊池的洗牌袋與開場曲。
- **選清單的標準**：不只確認清單存在與單曲 ≤ 10 分鐘，還要抽樣完整解析（不加 `--flat-playlist`）確認能播。官方唱片公司上傳的動畫 OP／ED 常鎖日本地區，實測 30～60% 無法播放。

## 預熱與預取

- **開場曲**：每台常駐一首「下一次開台要播的第一首」，bot 在背景呼叫 `Warm`，讓 music-server 先跑好 `yt-dlp -j` 並快取 info（4 小時 TTL 內有效）。開台時第一首跳過 extraction 直接串流；開場曲被用掉後立刻抽下一首並預熱。
- **下一首**：電台的下一首在當前曲開始時就排到佇列最前面，由 music-server 既有的 `prepare_front` 先取得 info，再於結束前 `PREFETCH_LEAD` 開好暫停中的 handle。
- **music-server 預取補強**（一般播放同樣受益）：
  - 預取觸發後若佇列前端改變，對新的前端重新預取，而不是放棄。
  - 太短的歌（剩餘時間不足預取提前量）一開始就預取。
  - 曲長未知時，從已取得的 info 補上曲長再排程預取。
- **背景工作讓路**：`Warm` 與背景 `Resolve` 合計最多同時佔用 1 個 yt-dlp 名額（預設共 4 個），且只在有空閒名額時才取用、不在 semaphore 排隊，因此不會排在之後才到的使用者請求前面。

## 壞歌快速跳過

- `EnqueueTracks.start_timeout_ms`：電台歌以 3 秒開播逾時取代預設 20 秒，逾時不重試。
- 電台歌若在 `prepare_front` 就無法取得 info，直接自佇列移除並發出 `TrackError`，不等輪到它才失敗。

## 網頁呈現

- 首頁新增「電台」卡片列（預設排第一，`homeOrder` 新增 `radio`；舊的排序缺少的區塊由前後端補在最後）：每台以配色漸層 + 圖示呈現（不載入外部圖片）；點一下開台，再點正在播的台則關閉。
- 播放列右區有電台控制：關閉時為電台圖示鈕（開選單選台），開啟時為「電台圖示 + 台名」膠囊並暫時取代自動播放鈕（收聽人數已在播放列的聽眾頭像堆疊顯示，膠囊不重複）；全螢幕也顯示膠囊。
- 電台清單（`GET /api/radio/stations`）整個頁面只抓一次；有台還在準備中時，視窗重新取得焦點會再抓。
- 播放電台歌時，全螢幕背景特效改用電台配色。
- 開台、切台、關台採**樂觀更新**，失敗還原並 Toast。
- SSE 只多一個小欄位 `state.radio`；此次不做 M13 差異更新，完成後以量測決定是否提前。

## 量測

- music-server：每首歌開播記錄 `startup_ms`（開始開啟 → Songbird `Playable`）、`prefetched`，以及與上一首結束的 `gap_ms`。
- bot：記錄開台／切台 API 從收到請求到 `TrackStarted` 的時間。
