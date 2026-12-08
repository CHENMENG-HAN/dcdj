<h1 align="center">
  <img src="docs/assets/icon.png" alt="dcdj" width="128">
</h1>

<h3 align="center">一起聽，一起猜。</h3>

<p align="center">
  自己架的 Discord 音樂機器人，附沉浸式網頁播放器（全螢幕同步歌詞），<br>
  還有讓整個語音頻道一起玩的猜歌遊戲。
</p>

<p align="center">
  <a href="https://github.com/CHENMENG-HAN/dcdj/actions/workflows/ci.yml"><img src="https://github.com/CHENMENG-HAN/dcdj/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://github.com/CHENMENG-HAN/dcdj/releases"><img src="https://img.shields.io/github/v/release/CHENMENG-HAN/dcdj?sort=semver" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="License: MIT"></a>
</p>

<p align="center"><a href="README.md">English</a> | <b>繁體中文</b></p>

<p align="center">
  <img src="docs/assets/demo.gif" alt="全螢幕播放器捲動同步歌詞，接著是一輪猜歌" width="720">
</p>

## 功能

- **沉浸式全螢幕播放器**：同步歌詞、封面，背景風格可自行調整。
- **猜歌派對**：整個語音頻道一起猜歌名或歌手，題目來自歌單、電台或伺服器熱門歌曲。
- **即時共用的佇列**：在 Discord 和瀏覽器都能操作，搜尋、拖曳排序，每個人都即時看到變化。
- **歌單、喜歡的歌曲與電台**：跨伺服器跟著你走，另有每個伺服器的播放紀錄與排行榜。
- **好架設**：一個 Docker Compose 檔、重啟後可還原佇列、英文與繁體中文、可選的 Spotify 連結。見[完整功能](docs/usage.md)。

<table>
  <tr>
    <td>
      <picture>
        <source media="(prefers-color-scheme: dark)" srcset="docs/assets/home-dark.png">
        <img src="docs/assets/home-light.png" alt="網頁控制台首頁">
      </picture>
    </td>
    <td><img src="docs/assets/queue.png" alt="網頁控制台佇列頁"></td>
  </tr>
</table>

## 快速開始

你需要：

- 一台一直開著、裝好 [Docker](docs/self-hosting/install.md#what-you-need) 的機器：家用伺服器、NAS、Raspberry Pi 4/5，或裝了 Docker Desktop 的桌機。
- 一個 Discord Bot token。[在 Discord Developer Portal 建立 Bot 並複製 token](docs/getting-started/discord-setup.md)（英文，約 5 分鐘）。

> [!TIP]
> dcdj 最適合架在家裡。有些音源網站會拒絕機房的 IP，在雲端主機上可能放不出歌。見[常見問題](docs/faq.md#songs-fail-with-confirm-youre-not-a-bot-what-can-i-do)。

### 1. 讓 Bot 出聲（約 10 分鐘）

下載 dcdj 需要的兩個檔案，並打開 `.env`：

**Linux / macOS**

```sh
mkdir dcdj && cd dcdj
curl -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
nano .env
```

**Windows（PowerShell）**

```powershell
mkdir dcdj; cd dcdj
curl.exe -fsSLO https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/docker-compose.yml
curl.exe -fsSL https://raw.githubusercontent.com/CHENMENG-HAN/dcdj/main/.env.example -o .env
notepad .env
```

把 Bot token 貼在 `DISCORD_TOKEN=` 後面並存檔。token 在 [Developer Portal](https://discord.com/developers/applications) 你的 Application 的 **Bot** 頁，按 **Reset Token** 取得。只需要設定這一項。接著啟動 dcdj 並檢查，每個平台的指令都一樣：

```sh
docker compose up -d
docker compose run --rm bot check-config
```

`check-config` 最後應該顯示 `All checks passed.`。接著[邀請 Bot](docs/getting-started/discord-setup.md#3-invite-the-bot-to-your-server)、進語音頻道，用歌名或網址執行 `/play`。

卡住了，或想知道細節（安裝 Docker、開機自動啟動、固定版本、從原始碼建置）？請看[完整安裝指南](docs/self-hosting/install.md)（英文）。

### 2. 打開網頁控制台（再 5 分鐘）

1. 在 [Developer Portal](https://discord.com/developers/applications) 打開你的 Application 的 **OAuth2** 頁面。新增 redirect `http://localhost:3235/auth/callback`，再按 **Reset Secret** 複製 client secret。
2. 貼到 `.env` 的 `DISCORD_CLIENT_SECRET=` 後面，再執行一次 `docker compose up -d`。
3. 在跑 dcdj 的那台機器上打開 <http://localhost:3235>，用 Discord 登入。

dcdj 跑在另一台機器上？用 `ssh -L 3235:localhost:3235 you@that-machine` 轉送連接埠，再打開同一個網址。想讓朋友用手機操作，就用 Caddy 或 Cloudflare Tunnel [加上 HTTPS](docs/self-hosting/web-console-access.md)。

## 文件

使用與自架文件目前只有英文版；架構與功能規格是中文。

| | |
|---|---|
| [安裝](docs/self-hosting/install.md) | 完整步驟、固定版本、從原始碼建置 |
| [使用說明](docs/usage.md) | 指令、網頁控制台、猜歌、DJ 身分組、自動播放、佇列還原 |
| [設定](docs/self-hosting/configuration.md) | 所有設定、Spotify 連結、電台、YouTube cookie |
| [維運](docs/self-hosting/operations.md) | 更新、備份、日誌、疑難排解、解除安裝 |
| [常見問題](docs/faq.md) | 支援的網站、Spotify、「確認你不是機器人」、儲存哪些使用者資料 |
| [所有文件](docs/README.md) | 包含系統架構與各功能規格 |

## 運作方式

兩個服務：TypeScript 寫的 bot（discord.js、Fastify、SQLite）負責和 Discord 溝通、提供網頁控制台；Rust 寫的音訊引擎（Songbird、yt-dlp）持有語音連線，支援 Discord 的 DAVE 端對端加密。重啟 bot 不會中斷音樂。細節見 [ARCHITECTURE.md](docs/ARCHITECTURE.md) 與[開發規劃](docs/ROADMAP.md)。

## 參與貢獻

歡迎回報問題、提出想法與送 PR。請先讀 [CONTRIBUTING.md](CONTRIBUTING.md)（英文），裡面有開發環境設定，包括不需要 Discord 就能開發網頁控制台的假後端。安全性問題請依 [SECURITY.md](SECURITY.md) 私下回報。

## 免責聲明

dcdj 只提供原始碼，沒有公開的 Bot 也沒有邀請連結，需要自行架設。它是獨立專案，與 Discord 及任何可播放音源的網站都沒有關聯，也未獲其認可或贊助。

你要為自己 instance 的使用方式負責，包括遵守 Discord 的條款、音源網站的條款，以及適用於你的著作權規範。

## 授權

[MIT](LICENSE)
