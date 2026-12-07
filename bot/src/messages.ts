// All user-facing strings live here, in two dictionaries. `zhTW` is the shape; `en` must match it
// key for key (and function signature for function signature), or the build fails.
import type { TrackInfo } from "./musicClient.js";

export const LOCALES = ["en", "zh-TW"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "en";

/** Anything starting with `zh` (zh-TW, zh-CN, zh-HK, zh-Hant...) maps to zh-TW; everything else is English. */
export function resolveLocale(input: string | null | undefined): Locale {
  return input?.trim().toLowerCase().startsWith("zh") ? "zh-TW" : DEFAULT_LOCALE;
}

/** Locale for the highest-priority entry of an Accept-Language header (`zh-TW,en;q=0.8`, `en`, ...). */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale {
  if (!header) return DEFAULT_LOCALE;
  let best: { tag: string; q: number } | null = null;
  for (const part of header.split(",")) {
    const [tag = "", ...params] = part.split(";").map((s) => s.trim());
    if (!tag || tag === "*") continue;
    const qParam = params.find((p) => p.toLowerCase().startsWith("q="));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    if (Number.isNaN(q) || q <= 0) continue;
    if (!best || q > best.q) best = { tag, q };
  }
  return resolveLocale(best?.tag);
}

export function formatDuration(ms: number, locale: Locale = DEFAULT_LOCALE): string {
  if (!ms) return messages(locale).unknownLength;
  const total = Math.round(ms / 1000);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = String(m).padStart(h ? 2 : 1, "0");
  const ss = String(s).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

// Keep messages short: say what happened, and a next step only when the user can act on it.
// No explanations of how things work, no "please try again later" filler.
const zhTW = {
  unknownLength: "未知長度",
  unknownUser: "未知使用者",
  needVoiceChannel: "請先加入語音頻道。",
  needSameChannel: "請先加入我所在的語音頻道。",
  djRequired: "只有 DJ 可以這麼做（需要 DJ 身分組或「管理伺服器」權限）。",
  autoplayName: "自動播放",
  radioName: "電台",
  guildOnly: "只能在伺服器中使用。",
  notPlaying: "目前沒有播放。",
  joinFailed: "無法加入語音頻道。",
  genericError: "發生錯誤，請再試一次。",
  searching: (q: string) => `🔎 ${q}`,
  nowPlaying: (t: TrackInfo) => `▶️ **${t.title}**（${formatDuration(t.durationMs, "zh-TW")}）`,
  queued: (t: TrackInfo, pos: number) => `➕ **${t.title}**（${formatDuration(t.durationMs, "zh-TW")}）· 第 ${pos} 首`,
  playlistAdded: (title: string, added: number, skipped: number, first: TrackInfo, startsNow: boolean) =>
    `📃 ${title ? `「${title}」` : "播放清單"} ${added} 首` +
    (skipped > 0 ? `，略過 ${skipped} 首` : "") +
    (startsNow ? `\n▶️ **${first.title}**` : ""),
  skipped: (t: TrackInfo) => `⏭️ 跳過 **${t.title}**`,
  previousTrack: (t: TrackInfo) => `⏮️ 上一首：**${t.title}**`,
  restartedTrack: (t: TrackInfo) => `⏮️ 重新播放 **${t.title}**`,
  restoredQueue: (n: number) => `▶️ 已還原 ${n} 首並繼續播放`,
  stopped: "⏹️ 已停止",
  paused: "⏸️ 已暫停",
  resumed: "▶️ 繼續播放",
  trackError: (t: TrackInfo) => `⚠️ 無法播放 **${t.title}**，已略過`,
  youtubeBlocked: "⚠️ YouTube 暫時限制了這台伺服器的請求，已停止播放（佇列保留）。約 15 分鐘後再加歌或點播佇列中的歌曲即可繼續。若有設定 YouTube cookie，可能已經過期，請重新匯出",
  loopSet: (label: string) => `🔁 循環：${label}`,
  shuffled: "🔀 已隨機排序",
  clearNothing: "沒有可清除的歌曲。",
  cleared: (n: number) => `🧹 已清除 ${n} 首`,
  undo: "復原",
  undone: (n: number) => `↩️ 已還原 ${n} 首`,
  undoExpired: "已超過復原時間。",
  spotifyDisabled: "此伺服器未啟用 Spotify 連結。",
  removed: (t: TrackInfo) => `🗑️ 已移除 **${t.title}**`,
  seeked: (ms: number) => `⏩ ${formatDuration(ms, "zh-TW")}`,
  badTimestamp: "時間格式不正確，例如 90 或 1:30。",
  queueEmpty: "佇列是空的。",
  playlistNotFound: "找不到這個歌單。",
  playlistEmpty: "這個歌單還沒有歌曲。",
  favoritesName: "喜歡的歌曲",
  sharedFavoritesName: (owner: string) => `${owner} 的喜歡的歌曲`,
  favoritesEmpty: "還沒有喜歡的歌曲。",
  playlistChoice: (name: string, n: number) => `${name} · ${n} 首`,
  sharedPlaylistChoice: (name: string, n: number, owner: string) => `${name} · ${n} 首 · ${owner}`,
  playbackFinished: "⏹️ 播放結束",
  playbackInterrupted: "⚠️ 播放中斷，請重新 `/play`。",
  playbackInterruptedSaved: "⚠️ 播放中斷。用 `/resume` 可繼續播放。",
  leftIdle: "💤 閒置太久，已離開",
  leftAlone: "👋 沒人在聽，已離開",
  leftAloneSaved: "👋 沒人在聽，已離開。用 `/resume` 可繼續播放。",
  nowPlayingTitle: "正在播放",
  loopLabel: { LOOP_OFF: "關閉", LOOP_TRACK: "單曲", LOOP_QUEUE: "整個佇列" },
  webWelcome: (url: string) => `👋 用 \`/play\` 點歌，或開網頁控制台：${url}`,
  webLink: (url: string) => `🌐 ${url}`,
  webDisabled: "網頁控制台未啟用。",
  queueNowPlaying: (title: string, duration: string) => `**正在播放**：${title}（${duration}）`,
  queueItem: (n: number, title: string, duration: string, who: string) => `\`${n}.\` ${title}（${duration}）— ${who}`,
  queueMore: (n: number) => `…還有 ${n} 首`,
  queueFooter: (loop: string, volume: number) => `\n循環：${loop}  音量：${volume}%`,
  np: {
    pausedSuffix: "（已暫停）",
    requestedBy: "點歌者",
    loop: "循環",
    volume: "音量",
    progress: "進度",
    length: "長度",
    previous: "上一首",
    resume: "繼續",
    pause: "暫停",
    skip: "跳過",
    stop: "停止",
  },
  commands: {
    play: { description: "播放歌曲（網址或關鍵字）", query: "網址、播放清單網址或搜尋關鍵字", next: "插播：排在下一首" },
    skip: { description: "跳過目前歌曲" },
    previous: { description: "回到上一首（播放超過 3 秒則重頭播放）" },
    stop: { description: "停止播放並清空佇列" },
    pause: { description: "暫停播放" },
    resume: { description: "繼續播放（或還原上次中斷的佇列）" },
    web: { description: "取得網頁控制台連結" },
    queue: { description: "顯示播放佇列" },
    nowplaying: { description: "顯示正在播放的歌曲" },
    loop: { description: "設定循環模式", mode: "循環模式" },
    shuffle: { description: "隨機排序佇列" },
    clear: { description: "清除接下來的佇列（目前歌曲繼續播放）" },
    remove: { description: "從佇列移除歌曲", position: "佇列中的位置（/queue 顯示的編號）" },
    seek: { description: "跳到歌曲的指定時間", time: "秒數、分:秒 或 時:分:秒" },
    playlist: {
      description: "我的歌單",
      play: { description: "播放我的歌單", name: "歌單名稱", shuffle: "隨機排序後加入", next: "插播：排在下一首" },
    },
  },
  web: {
    tooMany: "操作太頻繁，請稍候。",
    forbidden: "請求被拒絕。",
    badRequest: "請求內容不正確。",
    chartDisabled: "這個伺服器沒有開啟點歌者排行。",
    sessionExpired: "登入已過期，請重新登入。",
    queueChanged: "佇列剛剛變動了，請再試一次。",
    notInGuild: "找不到這個伺服器。",
    undoExpired: "已超過復原時間。",
    nothingSaved: "沒有可還原的佇列。",
    playlistLimit: "歌單數量已達上限。",
    playlistFull: "歌單已滿。",
    favoritesFull: "喜歡的歌曲數量已達上限。",
    badGuild: "只能公開到你和 Bot 都在的伺服器。",
    nothingFound: "找不到可加入的歌曲。",
    importedPlaylist: "匯入的歌單",
    copySuffix: "(複本)",
    lyricsDisabled: "此 Bot 未啟用歌詞。",
    lyricsTrackChanged: "歌曲剛剛換了。",
    lyricsTimeout: "查詢歌詞逾時，請再試一次。",
    lyricsFailed: "暫時無法取得歌詞，請再試一次。",
    radioUnknown: "找不到這個電台。",
    radioUnavailable: "這個電台還在準備中，請稍後再試。",
  },
  quiz: {
    name: "猜歌",
    sourceServer: "本伺服器的歌",
    sourceDj: "出題者模式",
    hiddenTitle: "🎵 猜歌進行中",
    announce: (source: string, rounds: number, url: string | undefined) => `🎵 **猜歌開始**：${source} · ${rounds} 題` + (url ? `\n加入：${url}` : ""),
    podium: (lines: string[]) => `🏆 **猜歌結束**\n${lines.join("\n")}`,
    podiumLine: (place: number, userId: string, points: number) => `${["🥇", "🥈", "🥉"][place] ?? `${place + 1}.`} <@${userId}> ${points.toLocaleString("zh-TW")} 分`,
    endedEarly: "🎵 猜歌已結束",
    active: "猜歌進行中，結束後才能這麼做。",
    exists: "這個伺服器已經有一場猜歌。",
    none: "目前沒有猜歌。",
    notEnough: (n: number) => `可用的歌只有 ${n} 首，不夠出題。`,
    notHost: "只有主持人可以這麼做。",
    notReady: "題目還在準備中。",
    notPlayer: "請先加入這場猜歌。",
    wrongPhase: "現在不能這麼做。",
    takeOverFailed: "無法開始播放，請再試一次。",
    isDj: "你是這題的出題者，不能作答自己的題目。",
    powerupUnavailable: "這個道具已用完或目前無法使用。",
    powerupAlreadyUsed: "這題已經使用過道具了。",
  },
  errors: {
    badVolume: "音量需介於 0–150。",
    noSuchPosition: "佇列沒有這個位置。",
    seekPastEnd: "超過歌曲長度。",
    notFound: "找不到這首歌。",
    live: "不支援直播。",
    tooLong: "歌曲太長。",
    queueFull: "佇列已滿。",
    unavailable: "音樂服務暫時無法使用。",
    spotifyFailed: "無法讀取 Spotify，請再試一次。",
  },
};

export type Messages = typeof zhTW;

const tracks = (n: number) => `${n} ${n === 1 ? "track" : "tracks"}`;

const en: Messages = {
  unknownLength: "Unknown length",
  unknownUser: "Unknown user",
  needVoiceChannel: "Join a voice channel first.",
  needSameChannel: "Join my voice channel first.",
  djRequired: "Only DJs can do that (needs the DJ role or Manage Server).",
  autoplayName: "Autoplay",
  radioName: "Radio",
  guildOnly: "This only works in a server.",
  notPlaying: "Nothing is playing.",
  joinFailed: "Couldn't join the voice channel.",
  genericError: "Something went wrong. Try again.",
  searching: (q) => `🔎 ${q}`,
  nowPlaying: (t) => `▶️ **${t.title}** (${formatDuration(t.durationMs, "en")})`,
  queued: (t, pos) => `➕ **${t.title}** (${formatDuration(t.durationMs, "en")}) · #${pos}`,
  playlistAdded: (title, added, skipped, first, startsNow) =>
    `📃 ${title ? `"${title}"` : "Playlist"}: ${tracks(added)}` +
    (skipped > 0 ? `, ${skipped} skipped` : "") +
    (startsNow ? `\n▶️ **${first.title}**` : ""),
  skipped: (t) => `⏭️ Skipped **${t.title}**`,
  previousTrack: (t) => `⏮️ Previous: **${t.title}**`,
  restartedTrack: (t) => `⏮️ Restarted **${t.title}**`,
  restoredQueue: (n) => `▶️ Restored ${tracks(n)} and resumed playback`,
  stopped: "⏹️ Stopped",
  paused: "⏸️ Paused",
  resumed: "▶️ Resumed",
  trackError: (t) => `⚠️ Couldn't play **${t.title}**, skipped`,
  youtubeBlocked: "⚠️ YouTube is temporarily blocking this server. Playback stopped (the queue is kept). Add or pick a song in about 15 minutes to continue. If YouTube cookies are set up, they may have expired: export them again",
  loopSet: (label) => `🔁 Loop: ${label}`,
  shuffled: "🔀 Shuffled",
  clearNothing: "There's nothing to clear.",
  cleared: (n) => `🧹 Cleared ${tracks(n)}`,
  undo: "Undo",
  undone: (n) => `↩️ Restored ${tracks(n)}`,
  undoExpired: "The undo has expired.",
  spotifyDisabled: "Spotify links aren't enabled on this server.",
  removed: (t) => `🗑️ Removed **${t.title}**`,
  seeked: (ms) => `⏩ ${formatDuration(ms, "en")}`,
  badTimestamp: "Invalid time. Use 90 or 1:30.",
  queueEmpty: "The queue is empty.",
  playlistNotFound: "Couldn't find that playlist.",
  playlistEmpty: "That playlist has no songs yet.",
  favoritesName: "Liked songs",
  sharedFavoritesName: (owner) => `${owner}'s liked songs`,
  favoritesEmpty: "You have no liked songs yet.",
  playlistChoice: (name, n) => `${name} · ${tracks(n)}`,
  sharedPlaylistChoice: (name, n, owner) => `${name} · ${tracks(n)} · ${owner}`,
  playbackFinished: "⏹️ Playback finished",
  playbackInterrupted: "⚠️ Playback was interrupted. Use `/play` again.",
  playbackInterruptedSaved: "⚠️ Playback was interrupted. Use `/resume` to continue.",
  leftIdle: "💤 Idle for too long, left the channel",
  leftAlone: "👋 No one is listening, left the channel",
  leftAloneSaved: "👋 No one is listening, left the channel. Use `/resume` to continue.",
  nowPlayingTitle: "Now playing",
  loopLabel: { LOOP_OFF: "Off", LOOP_TRACK: "Track", LOOP_QUEUE: "Queue" },
  webWelcome: (url) => `👋 Use \`/play\` to add songs, or open the web console: ${url}`,
  webLink: (url) => `🌐 ${url}`,
  webDisabled: "The web console is not enabled.",
  queueNowPlaying: (title, duration) => `**Now playing**: ${title} (${duration})`,
  queueItem: (n, title, duration, who) => `\`${n}.\` ${title} (${duration}) — ${who}`,
  queueMore: (n) => `…and ${n} more`,
  queueFooter: (loop, volume) => `\nLoop: ${loop}  Volume: ${volume}%`,
  np: {
    pausedSuffix: " (paused)",
    requestedBy: "Requested by",
    loop: "Loop",
    volume: "Volume",
    progress: "Progress",
    length: "Length",
    previous: "Previous",
    resume: "Resume",
    pause: "Pause",
    skip: "Skip",
    stop: "Stop",
  },
  commands: {
    play: { description: "Play a song (URL or search terms)", query: "URL, playlist URL or search terms", next: "Play next" },
    skip: { description: "Skip the current song" },
    previous: { description: "Go back to the previous song (restarts it after 3 s)" },
    stop: { description: "Stop playback and clear the queue" },
    pause: { description: "Pause playback" },
    resume: { description: "Resume playback (or restore the interrupted queue)" },
    web: { description: "Get the web console link" },
    queue: { description: "Show the queue" },
    nowplaying: { description: "Show the current song" },
    loop: { description: "Set the loop mode", mode: "Loop mode" },
    shuffle: { description: "Shuffle the queue" },
    clear: { description: "Clear the upcoming queue (the current song keeps playing)" },
    remove: { description: "Remove a song from the queue", position: "Position in the queue (the number /queue shows)" },
    seek: { description: "Jump to a time in the song", time: "Seconds, min:sec or h:min:sec" },
    playlist: {
      description: "My playlists",
      play: { description: "Play one of my playlists", name: "Playlist name", shuffle: "Shuffle before adding", next: "Play next" },
    },
  },
  web: {
    tooMany: "Too many requests. Wait a moment.",
    forbidden: "Request denied.",
    badRequest: "Invalid request.",
    chartDisabled: "The requester ranking is turned off on this server.",
    sessionExpired: "Your session expired. Sign in again.",
    queueChanged: "The queue just changed. Try again.",
    notInGuild: "Server not found.",
    undoExpired: "The undo has expired.",
    nothingSaved: "There is no saved queue to restore.",
    playlistLimit: "You've reached the playlist limit.",
    playlistFull: "The playlist is full.",
    favoritesFull: "Liked songs is full.",
    badGuild: "You can only share to servers that you and the bot are both in.",
    nothingFound: "Couldn't find any songs to add.",
    importedPlaylist: "Imported playlist",
    copySuffix: " (copy)",
    lyricsDisabled: "Lyrics aren't enabled on this bot.",
    lyricsTrackChanged: "The song just changed.",
    lyricsTimeout: "Looking up the lyrics timed out. Try again.",
    lyricsFailed: "Couldn't get the lyrics right now. Try again.",
    radioUnknown: "That station doesn't exist.",
    radioUnavailable: "This station is still getting ready. Try again in a moment.",
  },
  quiz: {
    name: "Music quiz",
    sourceServer: "This server's songs",
    sourceDj: "DJ Pick mode",
    hiddenTitle: "🎵 Music quiz in progress",
    announce: (source: string, rounds: number, url: string | undefined) => `🎵 **Music quiz started**: ${source} · ${rounds} rounds` + (url ? `\nJoin: ${url}` : ""),
    podium: (lines: string[]) => `🏆 **Music quiz over**\n${lines.join("\n")}`,
    podiumLine: (place: number, userId: string, points: number) => `${["🥇", "🥈", "🥉"][place] ?? `${place + 1}.`} <@${userId}> ${points.toLocaleString("en")} pts`,
    endedEarly: "🎵 Music quiz ended",
    active: "A music quiz is on. That has to wait until it ends.",
    exists: "This server already has a music quiz.",
    none: "There is no music quiz right now.",
    notEnough: (n: number) => `Only ${n} usable songs: not enough for a quiz.`,
    notHost: "Only the host can do that.",
    notReady: "The rounds are still being prepared.",
    notPlayer: "Join the quiz first.",
    wrongPhase: "That can't be done right now.",
    takeOverFailed: "Couldn't start playback. Try again.",
    isDj: "You're the DJ for this round and can't answer your own song.",
    powerupUnavailable: "That power-up isn't available right now.",
    powerupAlreadyUsed: "You already used a power-up on this round.",
  },
  errors: {
    badVolume: "Volume must be between 0 and 150.",
    noSuchPosition: "No track at that position.",
    seekPastEnd: "That's past the end of the song.",
    notFound: "Couldn't find that song.",
    live: "Live streams aren't supported.",
    tooLong: "That song is too long.",
    queueFull: "The queue is full.",
    unavailable: "The music service is unavailable.",
    spotifyFailed: "Couldn't read from Spotify. Try again.",
  },
};

const dictionaries: Record<Locale, Messages> = { en, "zh-TW": zhTW };

/** `requested_by` of tracks the bot queued itself (autoplay), instead of a Discord user id. */
export const AUTOPLAY_ID = "autoplay";
/** `requested_by` of tracks the radio queued is `radio:<station id>` (plain `radio` in history from before stations were named). */
export const RADIO_ID = "radio";
const RADIO_PREFIX = `${RADIO_ID}:`;

export const radioRequester = (stationId: string): string => `${RADIO_PREFIX}${stationId}`;
export const isRadioRequester = (requestedBy: string): boolean => requestedBy === RADIO_ID || requestedBy.startsWith(RADIO_PREFIX);
/** The station a radio requester names; null for anything else (and for the old plain `radio`). */
export const radioStationOf = (requestedBy: string): string | null => (requestedBy.startsWith(RADIO_PREFIX) ? requestedBy.slice(RADIO_PREFIX.length) : null);

/** Requesters that are the bot itself rather than a person. */
export const isBotRequester = (requestedBy: string): boolean => requestedBy === AUTOPLAY_ID || isRadioRequester(requestedBy);

/** How a requester is shown in Discord text: a mention, or the localized "Autoplay" / "Radio". */
export function requesterLabel(m: Messages, requestedBy: string): string {
  if (requestedBy === AUTOPLAY_ID) return m.autoplayName;
  if (isRadioRequester(requestedBy)) return m.radioName;
  return `<@${requestedBy}>`;
}

/** Dictionary for a locale. There is deliberately no global "current locale". */
export function messages(locale: Locale = DEFAULT_LOCALE): Messages {
  return dictionaries[locale];
}
