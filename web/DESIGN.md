# dcdj 網頁 — 設計系統與 UI 規格

> 本文件是 `web/` 介面設計的唯一依據（視覺 Token、版面、元件、互動、快捷鍵、無障礙與前端架構）。
> 後端 API、SQLite 與跨服務業務規則請見 [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md) 與 [`docs/features/`](../docs/features/)。

## 1. 設計原則

1. **工具優先，媒體點綴。** 骨架像 Linear、Raycast：中性色、資訊密度高、對齊嚴謹。媒體氛圍（大封面、封面取色與流動背景）只出現在全螢幕播放畫面。
2. **一套變數，沒有例外。** 所有顏色、字級、間距、圓角、陰影、時長都來自 §3 的設計變數。元件內不得出現任意值（`#xxxxxx`、`13.5px`、`[...]` 形式的 Tailwind 任意值），由 Oxlint `outtrue` 規則把關。
3. **鍵盤優先。** 每個主要操作都有快捷鍵，焦點永遠看得見，Tab 順序符合視覺順序。
4. **克制的動效。** 只有一個招牌動畫（播放列 ↔ 全螢幕的封面變形），其餘都是 ≤240ms 的功能性動效，並完整尊重 `prefers-reduced-motion`。
5. **唯讀也有價值。** 沒有控制權或非 DJ 時畫面照常顯示，只把受限控制停用並說明原因（`DisabledReason` / 橫幅），不擋住整個畫面。
6. **預留插座，不留空殼。** 尚未實作的功能一律隱藏，不放「即將推出」。

## 2. 技術棧

| 項目 | 選擇 |
|---|---|
| 框架 | React 19、Vite 8、TypeScript、Tailwind 4 |
| 元件庫 | **React Aria Components**（`react-aria-components`），無樣式，統一由 `src/ui/` 封裝並套用 §3 變數 |
| 動效 | Motion（`motion/react`） |
| 圖示 | Phosphor（`@phosphor-icons/react`）；播放控制用 `fill`，其餘用 `regular` |
| 字體 | Geist（英數，自帶字檔，開啟 `tnum`）；中文用系統字體 |
| 元件展示 | 開發模式的 `/dev/gallery` 頁面（不進正式建置） |

```css
--font-sans: 'Geist', 'PingFang TC', 'Microsoft JhengHei', 'Noto Sans TC', system-ui, sans-serif;
--font-mono: 'Geist Mono', ui-monospace, monospace;
```

嚴格 CSP（`script-src 'self'`、`style-src 'self'`）：字檔自帶或從 npm 引入，封面一律經 `/api/cover`（`src/lib/cover.ts`）。

## 3. 設計變數（`src/styles/tokens.css`）

主題只有深色（預設）與淺色兩套。偏好為 `system` / `light` / `dark`，以 `<html data-theme="light|dark">` 表示明確選擇（`system` 不設屬性）。
- **防閃白**：`public/theme-init.js` 為外部阻塞式 `<script src>`（符合 CSP），於首次繪製前讀取 `localStorage`（`dcdj:theme`）設定 `data-theme`；登入後以伺服器偏好同步校正（`lib/prefsSync.ts`）。
- **層疊與對比檢查**：`tokens.test.ts` 與 `themeInit.test.ts` 強制檢查六種主題組合與 WCAG AA 對比（`≥ 4.5:1`）。

### 3.1 色彩

| 變數 | 深色 | 淺色 | 用途 |
|---|---|---|---|
| `--bg` | `#0e0e11` | `#ffffff` | 頁面底色 |
| `--surface-1` | `#16161a` | `#f7f7f8` | 側欄、播放列 |
| `--surface-2` | `#1e1e23` | `#efeff1` | 懸停列、輸入框 |
| `--surface-3` | `#26262c` | `#e6e6e9` | 按下、選取列 |
| `--overlay` | `#1a1a1f` | `#ffffff` | 命令面板、選單、提示（搭配陰影） |
| `--border` | `rgb(255 255 255 / 0.08)` | `rgb(0 0 0 / 0.08)` | 分隔線、外框 |
| `--border-strong` | `rgb(255 255 255 / 0.14)` | `rgb(0 0 0 / 0.14)` | 輸入框、浮層外框 |
| `--text` | `#ededf0` | `#18181b` | 主要文字 |
| `--text-muted` | `#a1a1aa` | `#52525b` | 次要文字（頻道、點歌者） |
| `--text-subtle` | `#8a8a93` | `#6b6b74` | 第三層文字（時間戳、提示） |
| `--accent` | `#6d4aff` | `#5b3df5` | 主要按鈕底色、進度條、選取指示 |
| `--accent-hover` | `#7d5dff` | `#4e30e6` | 主要按鈕懸停 |
| `--accent-text` | `#a593ff` | `#5b3df5` | 強調色文字、連結、焦點環 |
| `--accent-soft` | `rgb(109 74 255 / 0.16)` | `rgb(91 61 245 / 0.10)` | 已選取、已加入的底色 |
| `--on-accent` | `#ffffff` | `#ffffff` | 強調色底上的文字 |
| `--success` | `#3ccf91` | `#14804a` | 「已加入 ✓」 |
| `--warning` | `#f5b544` | `#a15c00` | 權限提示 |
| `--danger` | `#ff6369` | `#cd2b31` | 錯誤、移除 |

對比強制規則：`--text`、`--text-muted`、`--text-subtle`、`--accent-text` 在 `--bg` / `--surface-1` / `--surface-2` 上皆 `≥ 4.5:1`；`--on-accent` 在 `--accent` 上 `≥ 4.5:1`。

### 3.2 字級、間距、圓角、層級與動效

- **字級**（字重僅用 400 / 500 / 600；所有數字皆加 `tabular-nums`）：
  `--text-xs` 12/16、`--text-sm` 13/18、`--text-md` 14/20（基準）、`--text-lg` 16/24、`--text-xl` 20/28、`--text-2xl` 28/36、`--text-3xl` 36/40（只用於猜歌倒數秒數等大型數字）。
- **間距與點擊區**：4px 格線（`4 8 12 16 20 24 32 40 48 64`）；桌機最小點擊區 32×32，主播放鈕 40×40。
- **圓角**：`--radius-xs` 4、`--radius-sm` 6、`--radius-md` 8、`--radius-lg` 12、`--radius-full`。
- **陰影與 z 層級**：陰影（`--shadow-overlay`）只給浮層，平面元素用 `--border` 或底色分層。z 層級：內容 0、側欄與播放列 10、全螢幕 20、命令面板／對話框 30、選單／提示 40、Toast 50。
- **動效**：`--dur-fast` 120ms、`--dur-base` 180ms、`--dur-slow` 240ms、`--ease-out` `cubic-bezier(0.2, 0, 0, 1)`；封面轉場為 Motion spring（stiffness 380, damping 36）。偵測到 `prefers-reduced-motion: reduce` 時改為純淡入淡出或 0ms。

## 4. 版面架構

### 4.1 主畫面（`AppShell`）

```
┌──────────┬─────────────────────────────────────────────┐
│ 伺服器 ▾ │  頁面標題                        [ / 搜尋 ]  │
│──────────│                                             │
│ ● 首頁   │                                             │
│ ○ 佇列   │          內容區（首頁 / 佇列 / 搜尋 /        │
│ ○ 搜尋   │           歷史 / 排行榜 / 歌單 / 收藏）       │
│ ○ 歷史   │                                             │
│ ○ 排行榜 │                                             │
│ ○ 歌單   │                                             │
│ ○ 收藏   │                                             │
│──────────│                                             │
│ 頭像 名稱│                                             │
├──────────┴─────────────────────────────────────────────┤
│ ▲ 權限／連線提示（需要時才出現，28px）                    │
├────────────────────────────────────────────────────────┤
│ [封面] 歌名 / 點歌者   ⇄ ⏮ ▶ ⏭ ↻   0:42 ━━━━━── 3:51  🔊 👥 ⤢ │
└────────────────────────────────────────────────────────┘
```

- **側欄**：寬 232px（`--surface-1`），`< 1024px` 收為 64px 圖示欄，`< 768px` 改頂端選單。頂端為伺服器切換器，中段為導覽，底部為使用者選單（外觀、語言、設定、登出）與明暗快速切換鈕。
- **播放列（`PlayerBar`）**：高 72px，左（30%：48px 封面、單行截斷歌名、愛心鈕、點歌者）、中（控制鈕與進度條）、右（自動播放開關、聽眾頭像堆疊與展開全螢幕）。播放器不提供音量控制：音量是整個語音頻道共用的，只在「設定 › 伺服器」的伺服器音量調整（需「管理伺服器」）；個人音量由 Discord 的使用者音量負責，快捷鍵說明面板底部有此提示。有歌曲時整列非控制區皆可點擊展開全螢幕（拖曳超過 4px 或選字時不觸發）。
- **電台控制（M24，`RadioMenu`）**：播放列右區自動播放鈕左側。電台關閉時是電台圖示鈕，點擊開啟電台選單；開啟時改為「電台圖示 + 台名」膠囊（與右側控制間留 12px），選單可切台或「關閉電台」，且自動播放鈕暫時隱藏（電台開啟時 autoplay 不作用）。全螢幕在歌名資訊下方（8px）顯示同一膠囊。權限同自動播放（無控制權停用、DJ 模式限 DJ）。規格見 [`radio.md`](../docs/features/radio.md)。
- **獨立頁面**：登入頁、伺服器選擇頁、設定頁（`/settings/{personal|server|system}`）不顯示側欄與播放列。

### 4.2 全螢幕播放畫面（`FullScreenPlayer`）

- 覆蓋整個視窗，左上角毛玻璃「⌄ 收合 `Esc`」鈕，頂部中央房間膠囊（見 [`room-presence.md`](../docs/features/room-presence.md)），左下角低調他人動態條。
- 左欄垂直置中：封面（最大 480px，`size="large"`，先顯小圖再淡入大圖避免轉場閃白）、較寬的單行歌名區（`max-w-180`）與愛心鈕、進度條、控制列（左端絕對定位自動播放鈕，維持主播放鈕置中）。
- 右欄寬 400px（預設收合，記在 `localStorage`），提供「歌詞 | 佇列 | 聽眾」分頁（歌詞停用時只顯「佇列 | 聽眾」），收起後右緣顯示「接下來 N 首」膠囊鈕。

### 4.3 全螢幕背景特效（`CoverFx` / `lib/fx/`）

- **六種風格**：`classic`（靜態 `CoverWash`，預設）、`soft`（柔光）、`aurora`（極光）、`neon`（霓虹，強制深色變數）、`film`（膠片顆粒）、`liquid`（液態網格）。
- **取色**：封面經 `/api/cover` 畫入 40×40 canvas，k-means（k=5）取五色並限制相對亮度（深色 ≤ 0.11、淺色 ≥ 0.30）；黑白封面補品牌紫。
- **效能與對比**：canvas 上限 30 fps（分頁隱藏或關閉時停止，減少動態時畫靜態幀）；每秒抽樣歌名後方像素動態調整 `--scrim` 遮罩確保 `≥ 4.5:1` 對比（由 `tokens.test.ts` 與 `nextScrim` 單元測試驗證）。
- **電台配色**：播放電台歌（`requestedBy === 'radio'`）時以電台設定的 2–3 色取代封面取色；顏色經 CSSOM（`style.setProperty`）套用，不使用 inline style 屬性。
- 在「設定 › 個人」以 6 張 16:10 即時預覽卡片（`IntersectionObserver` 控制繪製）搭配強度（0–100）與速度（0–300）滑桿即時切換。

## 5. 元件規範與共通互動

所有基礎元件集中在 `src/ui/` 並於 `/dev/gallery` 展示各狀態：
`RadioCard`、`RadioMenu`、`StationIcon`、`QuizChoice`、`Button`、`IconButton`、`HeartButton`、`Tooltip`、`Kbd`、`Slider`、`TrackRow`、`Cover`、`PlaylistCover`、`FavoritesCover`、`Menu`、`TextField`、`Switch`、`Select`、`NumberField`、`SegmentedControl`、`Tabs`、`ConfirmDialog`、`DisabledReason`、`Banner`、`Toast`、`EmptyState`、`ErrorState`、`Skeleton`、`CardRow`、`GuildIcon`、`MemberAvatar`、`Requester`。

### 共通互動規則

- **長歌名**：一律單行 `truncate`，完整文字放在 `title`。
- **播放器資訊行**：頻道與點歌者以間距（12px）分開，不用「·」分隔點。
- **樂觀更新邊界**：僅自動播放開關、開台／切台／關台、愛心收藏、個人偏好、首頁排序、佇列／歌單拖曳排序採用樂觀更新（失敗皆還原並 Toast）；其餘操作皆等伺服器回傳或 SSE 推送。
- **帶動作的 Toast**：只用在可立即反悔的操作（清空佇列「復原」、歌單／收藏移除「復原」、複製歌單「開啟」），由 React Aria Toast 區域管理（懸停／聚焦暫停計時）。
- **拖曳排序（佇列與個人歌單）**：使用 React Aria `useDragAndDrop`，懸停或聚焦顯示 `DotsSixVertical` 把手，並支援鍵盤 `Ctrl+↑ / Ctrl+↓`。
- **封面預載與尺寸**：小圖（預設）用於列表與播放列；`size=large` 用於全螢幕與搜尋預覽，曲目成為目前播放時由 `usePreloadCover` 背景預載。
- **自動播放點播者**：`id === 'autoplay'` 時以 `SparkleIcon` 圓形取代頭像並依語言顯示「自動播放推薦」。
- **電台點播者**：`id` 為 `radio` 或 `radio:<台>` 時以 `RadioIcon` 圓形（強調色底）取代頭像並顯示台名。台名一律依觀看者語言由前端以電台清單取得（伺服器的 state 是共用的，台名跟 Discord 伺服器語言）。播放列與全螢幕在電台開啟時，電台歌的點歌者行改顯頻道／歌手（膠囊已標示台名，不重複，沒有頻道時全螢幕整行省略）；電台關閉後仍在播的電台歌以電台圖示 + 台名標示。
- **電台卡片（`RadioCard`，首頁「電台」列，預設排第一）**：沿用 `CardRow`；卡面為台色漸層 + `StationIcon`（不載入外部圖片），台名下方只在有狀態時顯示一行（播放中／準備中，平時留白以對齊）；播放中的台顯示等化器並設 `aria-pressed`，可見文字即無障礙名稱。點擊開台，再點正在播的台則關閉；無控制權或非 DJ 時卡片為 `aria-disabled`，準備中的台不能開。
- **一鍵愛心位置**：播放列、全螢幕、佇列正在播放卡片、各清單列（`trailing` ⋯ 左側）、首頁歌曲卡右上角；搜尋列因 `listbox` 不可嵌套互動元件，改用滑鼠捷徑 `span` 並於 ⋯ 選單補齊鍵盤／螢幕閱讀器選項。

### 猜歌（M25，`features/quiz/`）

規格見 [`quiz.md`](../docs/features/quiz.md)。

- **入口**：路由 `/g/:id/quiz`（快捷鍵 `G Z`）、側欄「猜歌」（有開局時圖示帶強調色圓點）。有開局且不在猜歌頁時，頂部 `Banner`（info）顯示「猜歌進行中」與「前往加入」。
- **全視窗劇院（`QuizTheater`）**：進入猜歌頁即以 `FullScreenOverlay`（React Aria `ModalOverlay`，`data-scheme="dark"` 永遠深色）蓋住整個主控台，**全流程**（開局 → 大廳 → 倒數／作答 → 揭曉 → 結算）都不顯示側欄與播放列。背景為 M17 `CoverFx`：開局／大廳／作答用固定的品牌紫色盤、揭曉換成該曲封面取色、結算用紫＋暖金（`--warning`）聚光色盤。`Esc` 與左上按鈕離開劇院回到伺服器首頁（計分抽屜開著時 `Esc` 先收抽屜）。劇院疊在使用者原本所在的頁面上（`GuildPage` 的 `AnimatePresence`），進場 200ms 淡入＋由 1.02 縮回、離場 140ms 淡出（減少動態時只淡入淡出），不再是瞬間換頁。
- **浮動頂欄**（高 64px、透明底，`grid-cols-bar-center`）：左側只有與全螢幕播放器「收合」同款的 `Button variant="floating"`：`← 返回主畫面 Esc`（開局／大廳／結算）或 `⌄ 收合 Esc`（對戰中）；中央僅在對戰中顯示 `第 n / N 題`＋回合圓點；右側在對戰中只有同款 `floating`「‹ 排行榜」鈕（開關排行榜抽屜），大廳時為房主的「結束遊戲」。
- **聲音控制**：固定在舞台右下角的一顆毛玻璃膠囊，只有 UI 音效開關（鈴鐺圖示）；音樂音量不在劇院內調整（個人音量用 Discord 的使用者音量）。
- **旁觀者加入**：對戰中未加入者在秒數下方看到不能作答的原因與 hero「加入遊戲」。
- **排行榜抽屜（`QuizScoreboard`）**：預設收合，從右側滑出寬 360px 的磨砂面板（覆蓋舞台、不推擠版面），底部為房主的「結束遊戲」；列出完整排名、房主皇冠、連對火焰、已作答勾勾、揭曉 `+N` 與滾動數字總分；尊重 `prefers-reduced-motion`（改為淡入淡出）。
- **開局（`QuizSetup`）**：最大寬 1040px 的舞台，頂部標題「猜歌派對」。標題與卡片間距 16px。左欄（3/5）毛玻璃卡以 2×2 單行 `RadioCardOption variant="glass"`（圓角 8px、選中帶紫光、只有圖示＋名稱）選擇題庫（伺服器熱門／精選電台／歌單與收藏／外部連結），下方情境區依來源切換為（伺服器熱門無）電台小卡網格／歌單 `Select`／外部連結（40px `TextField size="lg"` 帶連結圖示，下方 `role="status"` 即時辨識行：清單 ✓、單曲 ⚠ 不可開房、無效連結 ✕）；右欄（2/5）為題數、作答秒數、題目類型、播放片段四組 `SegmentedControl`，底部為單行即時摘要（以細直線分隔各項，`Separated`）與全寬 `Button variant="hero" size="xl"`「開房間」。不提供出題者（DJ-Pick）來源。
- **大廳（`QuizLobby`）**：最大寬 880px。中央為 128px 黑膠外圈的 SVG 準備進度環（`role="progressbar"`，弧長以 SVG 屬性設定），可開局後轉 `--success` 並緩慢呼吸發光，下方文字「已就緒,可隨時開局／題目準備中…」；其下為置中換行排列的 280px 毛玻璃座位卡（只列已加入者；40px 頭像、本人淡紫高亮、房主皇冠、其他人綠色在線點；以 Motion spring 淡入縮放並 `layout` 平滑重新置中）；底部為置中 hero 主鈕「開始猜歌」（房主，前 3 題就緒才可按）或「加入遊戲」，僅在還不能開局或等待房主時多一行提示。
- **作答（`QuizRound` + `ui/QuizChoice`）**：中央固定高度的主視覺區（倒數、作答、揭曉三階段同座標，零版面跳動）：倒數時為毛玻璃圓盤內的脈動大數字；作答時為 240px 緩慢旋轉的神秘黑膠（`bg-vinyl` 溝紋、紫色圓標內嵌 `Equalizer`），外圈為每幀以 SVG `stroke-dashoffset` 縮減的倒數光環（剩 5 秒轉 `--warning`、3 秒轉 `--danger` 並脈動），下方為置中的 36px（`text-3xl`）等寬秒數（不顯示作答人數；旁觀者另顯示不能作答的原因與加入鈕）。下方最大寬 820px 的 2×2 `QuizChoice` 毛玻璃鍵帽卡（高 84px，鍵帽 `1`～`4`、歌名最多兩行、歌手），鍵盤 `1`～`4` 作答；已鎖定的選項亮紫框＋紫光＋右上「已鎖定」徽章，其餘轉暗。不提供道具。
- **揭曉**：主視覺原位換成橫向專輯構圖：220px 封面以 Motion spring 由 `blur(16px)` 解霧（減少動態時改為淡入），右側為結果徽章（答對 `+N`／答錯／未作答）、連對 ≥ 2 的暖金「n 連對」膠囊、28px 歌名與同一行的一鍵愛心、歌手；底緣一條 5 秒排空的細線預告下一題。選項卡：正解 `--success` 框＋綠光＋「正解」徽章、自己選錯 `--danger` 框＋叉叉、他人選過的錯誤選項轉暗、無人選的錯誤選項降到 45% 不透明；選該項的玩家頭像疊放在卡片右下角。
- **結算（`QuizResults`）**：上方為頒獎典禮（自然高度，不撐滿視窗）：暖金獎盃＋「本局結算」、2-1-3 高低階梯頒獎台（高 240／190／165px，依 `#3 → #2 → #1` 浮起，冠軍台紫底＋頂緣暖金光 `shadow-glow-gold`＋浮空皇冠），單人時改為置中個人戰績卡；4 名後以單行毛玻璃膠囊列出（名次、名字、分數，不用點分隔）；整頁可捲動但不顯示捲軸（`scrollbar-none`）；最多 3 顆亮點膠囊（最快答對／最長連對／全對達成；名字與數值以細直線分隔）；所有人都有 hero 鈕「再開一局」，只把自己帶回開局畫面（其他人的結算不受影響，有人開新局時才一起換成新大廳）。其下間隔 48px、最大寬 920px 的「本局歌單（N 首）」卡（「存成歌單」、`01` 起的題號、44px 封面、答對率最低的「本局大魔王」紅膠囊、歌手、答對率、最快者與秒數以細直線分隔（`Separated`，不用點）、一鍵愛心）。
- **劇院專用樣式**：`Button variant="hero"`（開房間、開始猜歌、加入遊戲、再開一局）為 8px 圓角（`rounded-md`）的發光紫鈕；毛玻璃卡／膠囊（`theater.ts` 的 `GLASS_CARD`、`GLASS_PILL`：`bg-surface-1/70` + `backdrop-blur-lg`）、光暈 utility（`shadow-glow-accent`／`-success`／`-danger`／`-gold`、SVG 用 `glow-accent`）、`bg-vinyl`、`animate-breathe`、`animate-drain`（皆於 `base.css`，減少動態時停止）；分數一律千分位等寬數字。
- **播放鎖定**：遊戲期間（倒數至揭曉）播放列全部停用，不顯示收藏、進度與時長（避免提示歌曲與片段位置），副標改為「猜歌進行中,播放器由遊戲控制」；全螢幕關閉且不能開啟；播放類全域快捷鍵全部停用；加入歌曲的入口以同一原因停用，佇列頁停用操作。
- **排行**：排行榜頁的種類切換新增「猜歌」（`QuizLeaderboard`，不分時間範圍），表格欄位為名次、玩家、場數、勝場、答對率、平均答對時間、最長連對、總分（窄螢幕隱藏次要欄位）。

## 6. 權限、連線與錯誤狀態

- **語音封鎖（`block`）**：`join-voice` / `other-channel` 時於播放列上方顯示 28px 警告橫幅，停用播放控制並說明原因；收藏、歌單管理、檢視與搜尋不受影響。
- **DJ 停用狀態（`DisabledReason`）**：停用按鈕無法觸發懸停與焦點，統一以可聚焦的 `DisabledReason`（`role="group"`）包裹以顯示 Tooltip 原因；受限快捷鍵直接略過不送請求。
- **連線狀態**：斷線顯示「重新連線中…」細條，逾 15 秒轉「無法連線」附重試；收到 `revoked` 退回伺服器選擇畫面。server 每 5 秒送 `ping`，串流靜默 12 秒（頁面回到前景時 7 秒）或猜歌倒數結束 3 秒仍未揭曉，就主動重開串流並重新同步。

## 7. 搜尋與命令面板（`features/search/`）

- 入口：全域 `/` 或 `Ctrl+K` 開啟命令面板（寬 640px、最高 70vh），與側欄「搜尋」頁共用同一元件（底層用 `ListBox` 以支援虛擬焦點留在輸入框）。
- 停止輸入 400ms 自動搜尋（< 2 字元不送、同查詢快取 5 分鐘、`AbortController` 取消過期請求、429 顯示倒數不彈 Toast）。
- **網址辨識（`urlDetect`）**：偵測 YouTube 影片／播放清單、SoundCloud、Spotify 連結（若 `features.spotify` 為 false 顯示停用提示）改顯網址卡片。
- **歌單加入模式**：從個人歌單詳細頁開啟命令面板時進入「加入到《歌單》」模式，隱藏插播／立即播放且不受語音控制權限制。

## 8. 鍵盤快捷鍵（`src/lib/shortcuts.ts`）

所有快捷鍵集中於單一表單，說明面板（`?`）與 Tooltip 共用同一來源；在輸入框中或按下不符修飾鍵時忽略。

| 快捷鍵 | 動作 |
|---|---|
| `Space` | 播放 / 暫停 |
| `Shift+→` / `Shift+←` | 下一首 / 上一首 |
| `←` / `→` | 倒轉 / 快轉 5 秒 |
| `S` / `L` / `A` | 隨機排序 / 循環模式 / 自動播放開關 |
| `F` | 展開或收合全螢幕 |
| `Q` / `Shift+L` / `U` | 全螢幕右側面板：佇列 / 歌詞 / 聽眾 |
| `Ctrl+↑` / `Ctrl+↓` | 佇列與個人歌單：上移 / 下移歌曲 |
| `Alt+Enter` / `Alt+Shift+Enter` | 搜尋、歷史、排行榜、歌單：插播 / 立即播放 |
| `/`、`Ctrl+K` | 開啟搜尋命令面板 |
| `G` 然後 `O` / `Q` / `S` / `H` / `C` / `Z` / `P` / `F` | 前往首頁 / 佇列 / 搜尋 / 歷史 / 排行榜 / 猜歌 / 歌單 / 喜歡的歌曲 |
| `1`～`4` | 猜歌作答（只在猜歌頁） |
| `?` / `Esc` | 快捷鍵說明面板 / 關閉最上層浮層 |

## 9. 國際化與語氣（`src/i18n/`）

- 支援 `zh-TW`（字典推導 `Messages` 型別）與 `en`（型別強制同步，缺鍵即編譯失敗）。
- 一律透過 `msg` 代理在 render 時即時讀取，**禁止**把翻譯字串存進模組常數、`useState` / `useMemo` / `useRef`（確保切換語言不重新掛載即可原地更新）。
- 中文簡短直接、不加驚嘆號、錯誤須指明下一步；英文採 sentence case、不加驚嘆號、正確處理單複數。

## 10. 無障礙

- 所有互動元素基於 React Aria，不在 `div` 綁定點擊（播放列整列點擊僅為輔助滑鼠捷徑，鍵盤路徑仍走內部按鈕）。
- 焦點環：`2px` `--accent-text` 外推 `2px`，僅於鍵盤焦點顯示（`data-focus-visible`）。
- 進度條提供 `aria-valuetext`；動態回饋使用 live region；每個元件測試均執行 `vitest-axe`，E2E 於深淺雙色執行完整 axe 掃描。

## 11. 前端目錄結構與依賴邊界

```
src/
  app/            App 外框、路由、側欄、全域快捷鍵、說明面板
  features/
    auth/         登入畫面、使用者選單
    charts/       伺服器排行榜
    favorites/    喜歡的歌曲
    guilds/       伺服器選擇與切換器
    history/      播放歷史
    home/         首頁與區塊排序
    player/       播放列、全螢幕、背景特效、歌詞、聽眾
    playlists/    個人與公開歌單
    queue/        佇列頁與還原卡片
    search/       命令面板與搜尋頁
    settings/     個人 / 伺服器 / 系統設定頁
  ui/             React Aria 基礎元件（與對應 *.test.tsx）
  hooks/ lib/ api/ styles/ i18n/ dev/
```

**單向依賴不變量（由 Oxlint `one-way-imports` 強制）**：`features/*` 之間不得互相引用內部檔案，共用邏輯一律經 `ui/`、`hooks/` 或 `lib/` 傳遞。
