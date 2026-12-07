# dcdj web

Discord 音樂機器人的網頁控制台。React 19、Vite 8、TypeScript 7、Tailwind 4，元件基於 React Aria Components，圖示用 Phosphor，動畫用 Motion，字體是自帶的 Geist。

**設計規格在 [`DESIGN.md`](./DESIGN.md)，是 UI 的唯一依據**（設計變數、版面、元件、鍵盤、文字、無障礙、實作階段與已知限制）。

## 指令

```bash
npm install
npm run dev          # http://127.0.0.1:5173，/api /auth /dev 代理到 3235
npm test             # vitest（含元件 axe 檢查與色彩對比測試）
npm run lint         # oxlint（含 outtrue 設計系統規則與 baseline）
npm run typecheck
npm run build        # 輸出 dist/
npm run test:e2e     # Playwright，需先 build
```

## 搭配 fake backend 開發

不需要 Discord 或音樂伺服器。在另一個終端機：

```bash
cd ../bot
npm run dev:fake     # 記憶體內的假後端，3235；登入立刻成功，身分是 Dev User
```

再到 `web/` 執行 `npm run dev`。切換模擬的語音狀態（試權限橫幅）：<http://127.0.0.1:5173/dev/voice?mode=same|idle|other|none>。要連真的 bot，設 `VITE_BACKEND=http://127.0.0.1:3235`（預設值）指向它。

## 端對端與無障礙測試

`e2e/` 用 Playwright 驅動真的瀏覽器，連到 bot 的 web server（fake backend，服務 `dist/`，帶著正式的 Content-Security-Policy）。每個 Playwright worker 會自己啟動一個專屬的 fake backend（`e2e/fixtures.ts`，埠 8100 加上 worker 序號），狀態互不干擾，所以測試並行執行（預設 3 個 worker，可用 `PW_WORKERS=n` 或 `--workers=n` 調整）。

```bash
npm run build
PW_CHANNEL=msedge npm run test:e2e         # 本機用已安裝的 Edge；也可用 chrome
npm run test:e2e                           # 用 Playwright 的 Chromium（npx playwright install chromium）
npx playwright test a11y                   # 只跑某一個檔案
```

- `smoke.spec.ts`：完整流程，登入 → 選伺服器 → 搜尋 → 加歌 → 播放 → 跳過 → 權限橫幅 → 登出。
- `a11y.spec.ts`：axe 檢查所有主要畫面，深色與淺色各一次，沒有排除任何規則。
- `layout.spec.ts`：900px 圖示欄、1280px 完整側欄、`prefers-reduced-motion` 下的全螢幕播放。
- `auth.setup.ts`：登入一次並存下 session，其他檔案從這個 session 開始（登入有每分鐘 20 次的限制）。session 是無狀態簽章 cookie，所有 fake backend 用同一把密鑰、cookie 不分埠，所以同一份在每個 worker 都有效。
- 新的 spec 請從 `./fixtures.ts` 匯入 `test`/`expect`，並在 `beforeEach` 用 `resetBackend` 重設狀態。

## 結構

```
src/
  app/          App 外框：AppShell、側欄、伺服器頁、全域快捷鍵、說明面板
  features/     auth/ charts/ favorites/ guilds/ history/ home/ player/ playlists/ queue/ search/ settings/（彼此不得引用內部檔案）
  ui/           以 React Aria 為底的基礎元件，每個元件旁有 *.test.tsx
  styles/       tokens.css（設計變數）、fonts.css、base.css
  i18n/         zh-TW.ts、en.ts（所有介面文字，型別強制雙語同步）
  dev/          /dev/gallery（只在開發模式打包）
  api/ hooks/ lib/ router.ts types.ts   資料層
e2e/            Playwright
```

## 元件展示 `/dev/gallery`

`npm run dev` 後開 <http://127.0.0.1:5173/dev/gallery>：所有 `ui/` 元件的各種狀態，淺色與深色並排（用 `data-theme` 覆寫設計變數）。正式建置不含這個頁面。

## 打包

`vite.config.ts` 把 react、react-aria 與 motion 拆成各自的 vendor chunk（改程式不會讓它們的快取失效）；伺服器頁（播放列、佇列、搜尋、全螢幕播放）是獨立的 chunk，登入畫面不載入它和 motion。

## 內容安全政策

只允許同源字型、圖片與腳本，所以 Vite 設定 `assetsInlineLimit: 0`，字體由 npm 套件自帶，封面一律走同源 `/api/cover`（`src/lib/cover.ts`）。行內 `<style>` 元素需要在 `bot/src/web/server.ts` 的 `STYLE_HASHES` 登記雜湊；行內 `style` 屬性是允許的。

`package.json` 裡的 `@emnapi/core` 與 `@emnapi/runtime` 沒有被程式引用：它們固定 WASM 備援套件的 peer 版本，讓不同版本的 npm 都能用同一份 lockfile 通過 `npm ci`，請保留。
