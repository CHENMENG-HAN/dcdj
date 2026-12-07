//! Per-guild playback state: Songbird driver, queue and event emission.
use std::{
    collections::{HashMap, VecDeque},
    num::NonZeroU64,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc, Mutex as StdMutex,
    },
    time::{Duration, Instant},
};

use async_trait::async_trait;
use songbird::{
    events::{Event, EventContext, EventHandler, TrackEvent},
    id::{ChannelId, GuildId, UserId},
    tracks::{PlayMode, ReadyState, Track, TrackHandle},
    ConnectionInfo, Driver,
};
use tokio::{
    sync::{broadcast, Mutex},
    time::timeout,
};
use tracing::{info, warn};
use uuid::Uuid;

use crate::{
    config::{Config, Limits, SharedLimits},
    cookies::Cookies,
    pb,
    queue::{self, EndReason, Loop, Placement, Requeue},
    source::{
        is_playlist_url, clean_meta, youtube_video_id, InfoJson, OpenOpts, Resolved, SearchHit, SongMeta, Source,
        SourceError, SubtitleTrack,
    },
    thumbnail,
};

type BoxFuture = std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>>;

const VOICE_CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
/// Start opening the next queued track this long before the current one ends.
const PREFETCH_LEAD: Duration = Duration::from_secs(15);
/// An error within this long after a track started counts as a failed start.
const FAST_FAIL_WINDOW: Duration = Duration::from_secs(20);
/// A started track that is not playable by then is treated as a failed start (its decoder can die
/// silently, e.g. a panic on an unexpected stream, and Songbird then never ends nor errors it).
const START_TIMEOUT: Duration = Duration::from_secs(20);
/// Lower bound for a per-track start timeout (`EnqueueTracks.start_timeout_ms`).
const MIN_START_TIMEOUT_MS: u64 = 1_000;
/// Upper bound for asking a handle about its state while holding the guild lock.
const HANDLE_PROBE_TIMEOUT: Duration = Duration::from_secs(1);
/// Only this many queue-front tracks keep their stored yt-dlp info JSON in memory; the rest are
/// fetched again (in the background) once they near the front.
const INFO_KEEP: usize = 8;
/// Limits for tracks handed in through `EnqueueTracks`.
const MAX_TITLE_CHARS: usize = 300;
const MAX_URL_BYTES: usize = 2048;
const MAX_QUERY_CHARS: usize = 300;
const MAX_REQUESTED_BY_CHARS: usize = 64;
const MAX_PLAYLIST_TITLE_CHARS: usize = 200;
const MAX_VOLUME: u32 = 150;
/// Most URLs one `Prepare` call extracts, and how many of them at a time.
pub const MAX_PREPARE_URLS: usize = 25;
const PREPARE_CONCURRENCY: usize = 4;
const DEFAULT_VOLUME: u32 = 100;
/// `TrackError.message` when YouTube refuses this server as a bot: the track stays first in the
/// queue and playback stops, instead of failing through the whole queue (clients match on it).
pub const BLOCKED_MESSAGE: &str = "youtube is temporarily blocking this server";

#[derive(Debug, thiserror::Error)]
pub enum PlayerError {
    #[error("invalid id: {0}")]
    InvalidId(&'static str),
    #[error("not connected to a voice channel")]
    NotConnected,
    #[error("queue is full")]
    QueueFull,
    #[error("nothing is playing")]
    NothingPlaying,
    #[error("voice connection failed")]
    Voice,
    #[error("{0}")]
    OutOfRange(&'static str),
    #[error("{0}")]
    InvalidArgument(&'static str),
    #[error("could not start the audio stream")]
    Stream,
    #[error(transparent)]
    Source(#[from] SourceError),
}

#[derive(Clone, Debug)]
pub struct QueuedTrack {
    id: u64,
    pub title: String,
    pub url: String,
    pub duration_ms: u64,
    pub requested_by: String,
    pub thumbnail_url: Option<String>,
    /// Set while the track still has to be matched to a playable source (e.g. a Spotify track);
    /// `url` is then only the original link. Cleared once matched.
    search_query: Option<String>,
    /// Stored `yt-dlp -j` output so opening the stream skips a second extraction. Never logged.
    info: Option<InfoJson>,
    /// Song metadata for lyrics; kept when `info` is dropped. Client values win, info fills gaps.
    meta: SongMeta,
    /// Background preparation (matching, info fetch) was tried; stops it from repeating forever.
    prepared: bool,
    /// Fail fast (`EnqueueTracks.start_timeout_ms`): this start timeout instead of
    /// [`START_TIMEOUT`], no retry, and dropped from the queue front when its info cannot be had.
    start_timeout: Option<Duration>,
    /// How it starts on its own; cleared once it has started.
    cue: Cue,
}

/// Where and how a track starts on its own (`TrackInfo.start_position_ms`, `skip_leading_silence`,
/// `open_early`). Cleared once the track has started, so a replay (previous, loop) starts from 0.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
struct Cue {
    start_ms: u64,
    skip_silence: bool,
    /// Open it (paused) as soon as it is next, not only near the current track's end.
    open_early: bool,
}

impl QueuedTrack {
    /// A track the background task still has something to do for.
    fn needs_prep(&self) -> bool {
        !self.prepared && (self.search_query.is_some() || !self.info.as_ref().is_some_and(InfoJson::is_fresh))
    }
}

impl From<&QueuedTrack> for pb::TrackInfo {
    fn from(t: &QueuedTrack) -> Self {
        pb::TrackInfo {
            id: t.id.to_string(),
            title: t.title.clone(),
            url: t.url.clone(),
            duration_ms: t.duration_ms,
            requested_by: t.requested_by.clone(),
            thumbnail_url: t.thumbnail_url.clone().unwrap_or_default(),
            search_query: t.search_query.clone().unwrap_or_default(),
            artist: t.meta.artist.clone(),
            track_name: t.meta.track_name.clone(),
            album: t.meta.album.clone(),
            channel: t.meta.channel.clone(),
            start_position_ms: t.cue.start_ms,
            skip_leading_silence: t.cue.skip_silence,
            open_early: t.cue.open_early,
        }
    }
}

impl From<pb::Placement> for Placement {
    fn from(p: pb::Placement) -> Self {
        match p {
            pb::Placement::End => Placement::End,
            pb::Placement::Next => Placement::Next,
            pb::Placement::Now => Placement::Now,
        }
    }
}

/// `EnqueueTracks.start_timeout_ms`: 0 is the server default, anything else is clamped.
fn fast_fail_timeout(ms: u32) -> Option<Duration> {
    (ms > 0).then(|| Duration::from_millis(u64::from(ms).clamp(MIN_START_TIMEOUT_MS, START_TIMEOUT.as_millis() as u64)))
}

/// Check `EnqueueTracks` input and turn it into queue entries (fresh ids, no yt-dlp involved).
fn build_tracks(
    raw: &[pb::TrackInfo],
    max_queue: usize,
    next_id: &AtomicU64,
    start_timeout: Option<Duration>,
) -> Result<Vec<QueuedTrack>, PlayerError> {
    if raw.is_empty() {
        return Err(PlayerError::InvalidArgument("no tracks"));
    }
    if raw.len() > max_queue {
        return Err(PlayerError::InvalidArgument("too many tracks"));
    }
    raw.iter()
        .map(|t| {
            let title = t.title.trim();
            if title.is_empty() {
                return Err(PlayerError::InvalidArgument("track title is empty"));
            }
            if title.chars().count() > MAX_TITLE_CHARS {
                return Err(PlayerError::InvalidArgument("track title is too long"));
            }
            if t.requested_by.chars().count() > MAX_REQUESTED_BY_CHARS {
                return Err(PlayerError::InvalidArgument("requested_by is too long"));
            }
            let query = t.search_query.trim();
            if query.chars().count() > MAX_QUERY_CHARS {
                return Err(PlayerError::InvalidArgument("search_query is too long"));
            }
            // Only a lyrics hint: trim and truncate rather than reject the whole batch.
            let meta = SongMeta {
                artist: clean_meta(&t.artist),
                track_name: clean_meta(&t.track_name),
                album: clean_meta(&t.album),
                channel: clean_meta(&t.channel),
            };
            let url = t.url.trim();
            if url.len() > MAX_URL_BYTES {
                return Err(PlayerError::InvalidArgument("track url is too long"));
            }
            if (!url.is_empty() || query.is_empty()) && !is_http_url(url) {
                return Err(PlayerError::InvalidArgument("track url must be an http(s) url"));
            }
            Ok(QueuedTrack {
                id: next_id.fetch_add(1, Ordering::Relaxed),
                title: title.to_string(),
                url: url.to_string(),
                duration_ms: t.duration_ms,
                requested_by: t.requested_by.clone(),
                thumbnail_url: thumbnail::is_allowed_url(&t.thumbnail_url).then(|| t.thumbnail_url.clone()),
                search_query: (!query.is_empty()).then(|| query.to_string()),
                info: None,
                meta,
                prepared: false,
                start_timeout,
                cue: Cue {
                    start_ms: queue::clamp_start_offset(t.start_position_ms, t.duration_ms),
                    skip_silence: t.skip_leading_silence,
                    open_early: t.open_early,
                },
            })
        })
        .collect()
}

/// What a URL plays, as returned by [`Music::resolve`].
#[derive(Debug)]
pub struct ResolveOutcome {
    pub tracks: Vec<pb::TrackInfo>,
    pub playlist_title: Option<String>,
    pub skipped: u32,
}

const RESOLVE_DEFAULT_LIMIT: usize = 100;
const RESOLVE_MAX_LIMIT: usize = 5000;

/// `Resolve` playlist limit: 0 means the default, anything above the maximum is clamped.
fn resolve_limit(requested: usize) -> usize {
    match requested {
        0 => RESOLVE_DEFAULT_LIMIT,
        n => n.min(RESOLVE_MAX_LIMIT),
    }
}

/// A resolved track as the client sees it: no queue id, requester or search query.
fn resolved_info(r: Resolved) -> pb::TrackInfo {
    pb::TrackInfo {
        id: String::new(),
        title: r.title,
        url: r.url,
        duration_ms: r.duration_ms,
        requested_by: String::new(),
        thumbnail_url: r.thumbnail_url.unwrap_or_default(),
        search_query: String::new(),
        artist: r.meta.artist,
        track_name: r.meta.track_name,
        album: r.meta.album,
        channel: r.meta.channel,
        start_position_ms: 0,
        skip_leading_silence: false,
        open_early: false,
    }
}

fn is_http_url(raw: &str) -> bool {
    url::Url::parse(raw).is_ok_and(|u| matches!(u.scheme(), "http" | "https") && u.host_str().is_some())
}

impl From<Loop> for pb::LoopMode {
    fn from(l: Loop) -> Self {
        match l {
            Loop::Off => pb::LoopMode::LoopOff,
            Loop::Track => pb::LoopMode::LoopTrack,
            Loop::Queue => pb::LoopMode::LoopQueue,
        }
    }
}

struct Current {
    track: QueuedTrack,
    handle: TrackHandle,
    reason: EndReason,
    error: Option<String>,
    /// Stream offset the handle started at (non-zero after /seek).
    offset_ms: u64,
    started_at: Instant,
    /// A failed start is retried once (yt-dlp fails transiently now and then).
    retried: bool,
    /// Songbird reported the track playable (its stream was opened and decoding works).
    playable: bool,
    /// It reused a prefetched handle (for the startup timing log).
    prefetched: bool,
    /// Its stream drops leading silence (kept for the one retry; the track's cue is cleared).
    skip_silence: bool,
}

/// Whether the start watchdog should give up on a track: it is still the current one, never
/// became playable, and has had `timeout` to do so.
fn start_stalled(is_current: bool, playable: bool, elapsed: Duration, timeout: Duration) -> bool {
    is_current && !playable && elapsed >= timeout
}

/// Whether the current track cannot be relied on to deliver an End event: it never became
/// playable, or its handle is gone, errored or stopped.
async fn current_is_dead(c: &Current) -> bool {
    if !c.playable {
        return true;
    }
    match timeout(HANDLE_PROBE_TIMEOUT, c.handle.get_info()).await {
        Ok(Ok(state)) => matches!(state.playing, PlayMode::Errored(_) | PlayMode::Stop | PlayMode::End),
        Ok(Err(_)) => true, // the handle is gone
        Err(_) => false,    // playable and merely slow to answer: its End event will come
    }
}

/// When to open the next track, given how much of the current one is left: [`PREFETCH_LEAD`]
/// before its end, or soon after it starts when it is shorter than that (plus some margin).
fn prefetch_delay(remaining: Duration) -> Duration {
    const SHORT_TRACK_DELAY: Duration = Duration::from_secs(1);
    if remaining > PREFETCH_LEAD + Duration::from_secs(5) {
        remaining - PREFETCH_LEAD
    } else {
        SHORT_TRACK_DELAY.min(remaining / 2)
    }
}

/// Log how long the current track took to become playable, whether it was prefetched and, after
/// a track finished on its own, the silence between the two (the radio's smoothness budget).
fn log_startup(gid: u64, p: &mut GuildPlayer) {
    let gap_ms = p.last_finished_at.take().map(|at| at.elapsed().as_millis() as u64);
    if let Some(cur) = p.current.as_ref() {
        info!(
            guild = gid,
            startup_ms = cur.started_at.elapsed().as_millis() as u64,
            prefetched = cur.prefetched,
            gap_ms,
            requested_by = %cur.track.requested_by,
            "track playable"
        );
    }
}

/// Next track, already opened (paused) so the gap between songs is minimal.
struct Prefetched {
    track_id: u64,
    handle: TrackHandle,
    /// Stream offset it was opened at (the track's cue).
    offset_ms: u64,
    /// How it was opened (loudnorm, leading silence).
    opts: OpenOpts,
}

/// A prefetched handle may be reused only for the same track, from the offset it was opened at,
/// and opened the same way (the guild's loudnorm option can change while a prefetch is waiting).
fn prefetch_reusable(
    pre_track_id: u64,
    pre_offset_ms: u64,
    pre_opts: OpenOpts,
    track_id: u64,
    offset_ms: u64,
    opts: OpenOpts,
) -> bool {
    pre_track_id == track_id && pre_offset_ms == offset_ms && pre_opts == opts
}

struct GuildPlayer {
    driver: Driver,
    connected: bool,
    queue: VecDeque<QueuedTrack>,
    current: Option<Current>,
    prefetched: Option<Prefetched>,
    paused: bool,
    loop_mode: Loop,
    volume: u32,
    /// A background task is matching/extracting the queue front (at most one per guild).
    preparing: bool,
    /// The front track is being matched before it can start (nothing is current meanwhile).
    start_pending: bool,
    /// Tracks that started this voice session, newest last (bounded; the current one is on top).
    history: VecDeque<QueuedTrack>,
    /// Start offset (queue track id, ms) for a track that has not started yet (`EnqueueTracks`).
    start_offset: Option<(u64, u64)>,
    /// Loudness normalisation for tracks that start from now on; survives voice sessions.
    loudnorm: bool,
    /// The current track reached its prefetch point: whatever is at the queue front should be
    /// opened (again, when the front changed since). Reset when a track starts.
    prefetch_due: bool,
    /// When the last track finished on its own, until the next one becomes playable (gap log).
    last_finished_at: Option<Instant>,
}

impl GuildPlayer {
    fn drop_prefetch(&mut self) {
        if let Some(pre) = self.prefetched.take() {
            let _ = pre.handle.stop();
        }
    }

    /// Keep memory bounded: stored info JSON lives only on the first few queued tracks and only
    /// while fresh. A dropped one is fetched again when the track gets near the front.
    fn trim_infos(&mut self) {
        for (i, t) in self.queue.iter_mut().enumerate() {
            if t.info.is_some() && (i >= INFO_KEEP || !t.info.as_ref().is_some_and(InfoJson::is_fresh)) {
                t.info = None;
                t.prepared = false;
            }
        }
    }
}

pub struct Music {
    cfg: Config,
    limits: SharedLimits,
    source: Source,
    guilds: StdMutex<HashMap<u64, Arc<Mutex<GuildPlayer>>>>,
    events: broadcast::Sender<pb::Event>,
    seq: AtomicU64,
    next_track_id: AtomicU64,
    instance_id: String,
    /// Background matching/extraction of the queue front (off in unit tests: no yt-dlp there).
    prepare_enabled: bool,
    /// Unit-test hook: `Driver::new` has no voice connection in tests so its mixer never ticks
    /// `get_info()`. When set, `try_take_paused_handle` treats a paused handle as immediately Playable.
    #[cfg(test)]
    assume_paused_playable: bool,
}

/// Result of a successful `play`: one track, or the first track of an expanded playlist.
pub struct PlayOutcome {
    pub first: QueuedTrack,
    /// 0 = starts now, otherwise the 1-based position of `first` in the queue.
    pub position: u32,
    pub added: u32,
    pub skipped: u32,
    pub playlist_title: Option<String>,
}

/// Result of a successful `previous`.
pub struct PreviousOutcome {
    pub track: QueuedTrack,
    pub restarted: bool,
}

pub fn parse_id(raw: &str, what: &'static str) -> Result<NonZeroU64, PlayerError> {
    raw.parse::<u64>().ok().and_then(NonZeroU64::new).ok_or(PlayerError::InvalidId(what))
}

impl Music {
    pub fn new(cfg: Config) -> Arc<Self> {
        Self::build(cfg, true)
    }

    fn build(cfg: Config, prepare_enabled: bool) -> Arc<Self> {
        let (events, _) = broadcast::channel(1024);
        let limits = SharedLimits::new(cfg.limits());
        Arc::new(Self {
            source: Source::new(
                cfg.ytdlp_concurrency,
                limits.clone(),
                cfg.ytdlp_extra_args.clone(),
                Cookies::new(cfg.ytdlp_cookies.clone()),
                cfg.ffmpeg_path.clone(),
            ),
            cfg,
            limits,
            guilds: StdMutex::new(HashMap::new()),
            events,
            seq: AtomicU64::new(1),
            next_track_id: AtomicU64::new(1),
            instance_id: Uuid::new_v4().to_string(),
            prepare_enabled,
            #[cfg(test)]
            assume_paused_playable: false,
        })
    }

    /// Keep yt-dlp current: update at startup, then every `interval`.
    pub fn spawn_ytdlp_updater(&self) {
        let interval = self.cfg.ytdlp_update_interval;
        let source = self.source.clone();
        tokio::spawn(async move {
            source.refresh_version().await;
            let Some(interval) = interval else {
                return;
            };
            loop {
                source.self_update().await;
                tokio::time::sleep(interval).await;
            }
        });
    }

    pub async fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, PlayerError> {
        Ok(self.source.search(query, limit).await?)
    }

    /// Tracks related to a YouTube video (empty for anything else); see the proto.
    pub async fn related(&self, url: &str, limit: usize) -> Result<Vec<SearchHit>, PlayerError> {
        Ok(self.source.related(url, limit).await?)
    }

    /// Manual subtitle tracks for a YouTube video (empty for non-YouTube URLs). Checks currently
    /// playing guild tracks' cached `InfoJson` first so active tracks need no extra `yt-dlp` call.
    pub async fn subtitles(&self, url: &str) -> Result<Vec<SubtitleTrack>, PlayerError> {
        let Some(video_id) = youtube_video_id(url) else {
            return Ok(Vec::new());
        };
        let guilds: Vec<_> = self.guilds.lock().unwrap().values().cloned().collect();
        for guild in guilds {
            let p = guild.lock().await;
            if let Some(cur) = &p.current {
                let t = &cur.track;
                if t.url == url || youtube_video_id(&t.url).as_deref() == Some(video_id.as_str()) {
                    if let Some(info) = t.info.as_ref().filter(|i| i.is_fresh()) {
                        return Ok(info.subtitles());
                    }
                }
            }
        }
        Ok(self.source.subtitles(url).await?)
    }

    /// Describe what `url` plays without enqueueing anything or touching a guild (see the proto's
    /// `Resolve`). Playlist URLs expand flat via [`Source::resolve_playlist`], which already drops
    /// live / too-long / unavailable entries with the current limits (the same as `play`); any
    /// other http(s) URL is a single track. `limit` is clamped to 1..=5000 (0 means 100).
    pub async fn resolve(&self, url: &str, limit: usize, background: bool) -> Result<ResolveOutcome, PlayerError> {
        if !is_http_url(url) {
            return Err(PlayerError::InvalidArgument("url must be an http(s) url"));
        }
        let (resolved, playlist_title, skipped) = if is_playlist_url(url) {
            let list = self.source.resolve_playlist(url, resolve_limit(limit), background).await?;
            (list.tracks, list.title, list.skipped)
        } else {
            match self.source.resolve(url).await {
                Ok(r) => (vec![r], None, 0),
                // Could never play: dropped and counted, so the result is "nothing playable".
                Err(SourceError::Live | SourceError::TooLong) => return Err(PlayerError::Source(SourceError::NotFound)),
                Err(e) => return Err(e.into()),
            }
        };
        let playlist_title =
            playlist_title.map(|t| t.trim().chars().take(MAX_PLAYLIST_TITLE_CHARS).collect::<String>()).filter(|t| !t.is_empty());
        info!(tracks = resolved.len(), skipped, playlist = playlist_title.is_some(), "resolved url");
        Ok(ResolveOutcome { tracks: resolved.into_iter().map(resolved_info).collect(), playlist_title, skipped })
    }

    /// Extract the info of single-track URLs ahead of time, in the background (see the proto's
    /// `Warm`). Returns at once. Non-http(s) URLs are ignored.
    pub fn warm(&self, urls: Vec<String>) {
        let urls: Vec<String> =
            urls.into_iter().map(|u| u.trim().to_string()).filter(|u| is_http_url(u) && !is_playlist_url(u)).collect();
        if urls.is_empty() {
            return;
        }
        let source = self.source.clone();
        tokio::spawn(async move { source.warm(&urls).await });
    }

    /// Extract single-track URLs now (see the proto's `Prepare`): at most [`PREPARE_CONCURRENCY`]
    /// at a time, one result per URL in request order. URLs that are not http(s) single tracks are
    /// reported as not playable without running yt-dlp.
    pub async fn prepare(&self, urls: Vec<String>) -> Result<Vec<pb::PreparedTrack>, PlayerError> {
        if urls.len() > MAX_PREPARE_URLS {
            return Err(PlayerError::InvalidArgument("too many urls"));
        }
        let gate = Arc::new(tokio::sync::Semaphore::new(PREPARE_CONCURRENCY));
        let mut jobs = tokio::task::JoinSet::new();
        for (i, raw) in urls.iter().enumerate() {
            let url = raw.trim().to_string();
            if url.len() > MAX_URL_BYTES || !is_http_url(&url) || is_playlist_url(&url) {
                continue;
            }
            let (source, gate) = (self.source.clone(), gate.clone());
            jobs.spawn(async move {
                let _slot = gate.acquire_owned().await;
                (i, source.prepare(&url).await)
            });
        }
        let mut out: Vec<pb::PreparedTrack> =
            urls.into_iter().map(|url| pb::PreparedTrack { url, playable: false, track: None }).collect();
        while let Some(done) = jobs.join_next().await {
            if let Ok((i, Some(resolved))) = done {
                out[i].playable = true;
                out[i].track = Some(resolved_info(resolved));
            }
        }
        info!(urls = out.len(), playable = out.iter().filter(|t| t.playable).count(), "prepared tracks");
        Ok(out)
    }

    /// The limits in effect.
    pub fn limits(&self) -> Limits {
        self.limits.get()
    }

    pub fn ytdlp_version(&self) -> String {
        self.source.ytdlp_version()
    }

    /// Replace the runtime limits; existing queues are not trimmed.
    pub fn set_limits(&self, limits: &pb::Limits) -> Result<(), PlayerError> {
        let new = Limits {
            max_queue: limits.max_queue as usize,
            max_playlist_tracks: limits.max_playlist_tracks as usize,
            max_track_duration: Duration::from_millis(limits.max_track_duration_ms),
        };
        new.validate().map_err(PlayerError::InvalidArgument)?;
        self.limits.set(new);
        info!(?new, "limits changed");
        Ok(())
    }

    /// Per-guild options; creates the guild entry when missing so they apply once it connects.
    pub async fn set_guild_options(&self, guild_id: &str, loudnorm: bool) -> Result<(), PlayerError> {
        let gid = parse_id(guild_id, "guild_id")?.get();
        let guild = self.guild(gid);
        guild.lock().await.loudnorm = loudnorm;
        Ok(())
    }

    pub fn subscribe(&self) -> broadcast::Receiver<pb::Event> {
        self.events.subscribe()
    }

    fn guild(&self, id: u64) -> Arc<Mutex<GuildPlayer>> {
        let mut map = self.guilds.lock().unwrap();
        map.entry(id)
            .or_insert_with(|| {
                Arc::new(Mutex::new(GuildPlayer {
                    driver: Driver::new(songbird::Config::default()),
                    connected: false,
                    queue: VecDeque::new(),
                    current: None,
                    prefetched: None,
                    paused: false,
                    loop_mode: Loop::Off,
                    volume: DEFAULT_VOLUME,
                    preparing: false,
                    start_pending: false,
                    history: VecDeque::new(),
                    start_offset: None,
                    loudnorm: false,
                    prefetch_due: false,
                    last_finished_at: None,
                }))
            })
            .clone()
    }

    fn existing_guild(&self, id: u64) -> Option<Arc<Mutex<GuildPlayer>>> {
        self.guilds.lock().unwrap().get(&id).cloned()
    }

    fn guild_for(&self, guild_id: &str) -> Result<(u64, Arc<Mutex<GuildPlayer>>), PlayerError> {
        let gid = parse_id(guild_id, "guild_id")?.get();
        let guild = self.existing_guild(gid).ok_or(PlayerError::NotConnected)?;
        Ok((gid, guild))
    }

    fn emit(&self, guild_id: u64, kind: pb::event::Kind) {
        let event = pb::Event {
            seq: self.seq.fetch_add(1, Ordering::Relaxed),
            guild_id: guild_id.to_string(),
            kind: Some(kind),
        };
        // No subscribers is fine (bot not connected yet).
        let _ = self.events.send(event);
    }

    fn emit_state(&self, gid: u64, p: &GuildPlayer) {
        self.emit(
            gid,
            pb::event::Kind::StateChanged(pb::StateChanged {
                paused: p.paused,
                loop_mode: pb::LoopMode::from(p.loop_mode) as i32,
                volume: p.volume,
            }),
        );
    }

    // ---- voice -----------------------------------------------------------------------------

    pub async fn update_voice(&self, req: pb::UpdateVoiceRequest) -> Result<(), PlayerError> {
        let guild_id = parse_id(&req.guild_id, "guild_id")?;
        let info = ConnectionInfo {
            channel_id: ChannelId(parse_id(&req.channel_id, "channel_id")?),
            endpoint: req.endpoint,
            guild_id: GuildId(guild_id),
            session_id: req.session_id,
            token: req.token,
            user_id: UserId(parse_id(&req.user_id, "user_id")?),
        };

        let guild = self.guild(guild_id.get());
        let mut p = guild.lock().await;
        match timeout(VOICE_CONNECT_TIMEOUT, p.driver.connect(info)).await {
            Ok(Ok(())) => {
                p.connected = true;
                info!(guild = %guild_id, "voice connected");
                Ok(())
            }
            Ok(Err(e)) => {
                warn!(guild = %guild_id, error = ?e, "voice connect failed");
                p.connected = false;
                Err(PlayerError::Voice)
            }
            Err(_) => {
                warn!(guild = %guild_id, "voice connect timed out");
                p.connected = false;
                Err(PlayerError::Voice)
            }
        }
    }

    pub async fn leave_voice(self: &Arc<Self>, guild_id: &str) -> Result<(), PlayerError> {
        let gid = parse_id(guild_id, "guild_id")?.get();
        let Some(guild) = self.existing_guild(gid) else {
            return Ok(());
        };
        let mut p = guild.lock().await;
        p.queue.clear();
        p.history.clear();
        p.start_offset = None;
        p.start_pending = false;
        self.stop_everything_locked(gid, &mut p).await;
        p.driver.leave();
        p.connected = false;
        Ok(())
    }

    // ---- playback --------------------------------------------------------------------------

    pub async fn play(
        self: &Arc<Self>,
        guild_id: &str,
        query: &str,
        requested_by: &str,
        placement: Placement,
    ) -> Result<PlayOutcome, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        if !guild.lock().await.connected {
            return Err(PlayerError::NotConnected);
        }

        // Resolve outside the guild lock: yt-dlp can take a couple of seconds.
        let (resolved, playlist_title, skipped) = if is_playlist_url(query) {
            let list = self.source.resolve_playlist(query, self.limits.get().max_playlist_tracks, false).await?;
            (list.tracks, list.title, list.skipped)
        } else {
            (vec![self.source.resolve(query).await?], None, 0)
        };
        let tracks: Vec<QueuedTrack> = resolved
            .into_iter()
            .map(|r| QueuedTrack {
                id: self.next_track_id.fetch_add(1, Ordering::Relaxed),
                title: r.title,
                url: r.url,
                duration_ms: r.duration_ms,
                requested_by: requested_by.to_string(),
                thumbnail_url: r.thumbnail_url,
                search_query: None,
                info: r.info,
                meta: r.meta,
                prepared: false,
                start_timeout: None,
                cue: Cue::default(),
            })
            .collect();

        let mut p = guild.lock().await;
        if !p.connected {
            return Err(PlayerError::NotConnected);
        }
        self.enqueue_locked(gid, &mut p, tracks, skipped, playlist_title, placement).await
    }

    /// Add tracks that are already described (no yt-dlp lookup for those with a playable `url`;
    /// tracks with a `search_query` are matched when they near the front).
    pub async fn enqueue_tracks(
        self: &Arc<Self>,
        guild_id: &str,
        tracks: &[pb::TrackInfo],
        placement: Placement,
        playlist_title: &str,
        start_position_ms: u64,
        start_timeout_ms: u32,
    ) -> Result<PlayOutcome, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let tracks =
            build_tracks(tracks, self.limits.get().max_queue, &self.next_track_id, fast_fail_timeout(start_timeout_ms))?;
        let title = playlist_title.trim().chars().take(MAX_PLAYLIST_TITLE_CHARS).collect::<String>();
        let mut p = guild.lock().await;
        if !p.connected {
            return Err(PlayerError::NotConnected);
        }
        let title = (!title.is_empty()).then_some(title);
        self.enqueue_locked_at(gid, &mut p, tracks, 0, title, placement, start_position_ms).await
    }

    /// Add `tracks` at `placement` (starting playback when idle, or ending the current track for
    /// `Now`) and emit events. Caller holds the guild lock.
    async fn enqueue_locked(
        self: &Arc<Self>,
        gid: u64,
        p: &mut GuildPlayer,
        tracks: Vec<QueuedTrack>,
        skipped: u32,
        playlist_title: Option<String>,
        placement: Placement,
    ) -> Result<PlayOutcome, PlayerError> {
        self.enqueue_locked_at(gid, p, tracks, skipped, playlist_title, placement, 0).await
    }

    /// [`Self::enqueue_locked`] with a start offset for the first track; it applies only when that
    /// track starts right away (idle player, or `Now`) and is clamped to the track's duration.
    #[allow(clippy::too_many_arguments)]
    async fn enqueue_locked_at(
        self: &Arc<Self>,
        gid: u64,
        p: &mut GuildPlayer,
        tracks: Vec<QueuedTrack>,
        skipped: u32,
        playlist_title: Option<String>,
        placement: Placement,
        start_position_ms: u64,
    ) -> Result<PlayOutcome, PlayerError> {
        let first = tracks[0].clone();
        // A pending lazy match counts as "something is about to play": the queue front is that
        // track (position 1 for clients), so `Next` goes behind it and nothing needs starting.
        // `Now` goes before it; the matching task then sees a new front and starts that one.
        let pending = p.start_pending;
        let idle = p.current.is_none() && !pending;
        let before = p.queue.len();
        let outcome = queue::add_at(&mut p.queue, tracks, self.limits.get().max_queue, placement, pending)
            .map_err(|_| PlayerError::QueueFull)?;
        let position = queue::start_position(idle, pending, before, placement);
        let (added, skipped) = (outcome.added, skipped + outcome.skipped);
        if placement != Placement::End {
            p.drop_prefetch(); // queue front changed
        }
        if idle || placement == Placement::Now {
            // Applied when the track actually starts (it may still need matching, or wait for the
            // current track to end).
            let offset = queue::clamp_start_offset(start_position_ms, first.duration_ms);
            p.start_offset = (offset > 0).then_some((first.id, offset));
        }
        if idle {
            self.advance_locked(gid, p).await;
        } else if placement == Placement::Now {
            // Same as /skip: the end handler applies the loop mode, then plays the new front.
            self.skip_current_locked(gid, p).await;
        }
        // One event per play call, however many tracks were added. When idle, the first track
        // left the queue (TrackStarted covers that), so only a non-empty remainder is a change.
        let changed = if idle { !p.queue.is_empty() } else { added > 0 };
        if changed {
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        }
        self.schedule_prepare(gid, p);
        Ok(PlayOutcome { first, position, added, skipped, playlist_title })
    }

    /// Start the next queued track, emitting events. Caller holds the guild lock.
    async fn advance_locked(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        if p.start_pending {
            return; // a task is matching the front track and will start it
        }
        self.advance_inner(gid, p).await;
        self.schedule_prepare(gid, p);
    }

    async fn advance_inner(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        p.paused = false;
        loop {
            match p.queue.front() {
                None => {
                    p.drop_prefetch();
                    p.current = None;
                    p.last_finished_at = None; // whatever plays next is not a song-to-song gap
                    self.emit(gid, pb::event::Kind::QueueEmpty(pb::QueueEmpty {}));
                    return;
                }
                Some(t) if t.search_query.is_some() => {
                    // Matching needs yt-dlp for seconds: never under the guild lock.
                    p.drop_prefetch();
                    p.current = None;
                    p.start_pending = true;
                    let this = self.clone();
                    tokio::spawn(this.resume_start(gid));
                    return;
                }
                Some(_) => {}
            }
            let track = p.queue.pop_front().expect("front checked above");
            let offset = match p.start_offset.take() {
                Some((id, ms)) if id == track.id => ms,
                other => {
                    p.start_offset = other; // belongs to a track that has not reached the front yet
                    track.cue.start_ms
                }
            };
            match self.start_track(gid, p, track.clone(), offset, true).await {
                Ok(()) => {
                    let info: pb::TrackInfo = (&p.current.as_ref().expect("just started").track).into();
                    queue::push_history(&mut p.history, history_entry(&track), queue::HISTORY_MAX);
                    self.emit(
                        gid,
                        pb::event::Kind::TrackStarted(pb::TrackStarted { track: Some(info) }),
                    );
                    return;
                }
                Err(e) => {
                    warn!(error = %e, url = %track.url, "failed to start track");
                    if self.source.blocked() {
                        self.halt_blocked_locked(gid, p, track);
                        return;
                    }
                    self.emit(
                        gid,
                        pb::event::Kind::TrackError(pb::TrackError {
                            track: Some((&track).into()),
                            message: "could not start playback".into(),
                        }),
                    );
                }
            }
        }
    }

    /// Match the unmatched front track (outside the guild lock), then start it. Runs while
    /// `start_pending` is set; a track that cannot be matched fails like one that cannot start.
    fn resume_start(self: Arc<Self>, gid: u64) -> BoxFuture {
        // Boxed: this and `advance_locked` call each other.
        Box::pin(async move {
            let Some(guild) = self.existing_guild(gid) else {
                return;
            };
            loop {
                let (id, query, duration_ms) = {
                    let mut p = guild.lock().await;
                    if p.current.is_some() || !p.connected {
                        p.start_pending = false;
                        return;
                    }
                    let job = p.queue.front().and_then(|t| t.search_query.clone().map(|q| (t.id, q, t.duration_ms)));
                    match job {
                        Some(job) => job,
                        None => {
                            p.start_pending = false;
                            self.advance_locked(gid, &mut p).await;
                            return;
                        }
                    }
                };

                let matched = self.source.match_track(&query, duration_ms).await;

                let mut p = guild.lock().await;
                if p.queue.front().map(|t| t.id) != Some(id) {
                    continue; // the queue changed meanwhile: look at the new front
                }
                match matched {
                    Ok(hit) => {
                        let front = p.queue.front_mut().expect("front checked above");
                        front.url = hit.url;
                        front.search_query = None;
                        front.meta.fill_empty(&SongMeta { channel: hit.channel, ..Default::default() });
                    }
                    Err(SourceError::Blocked) => {
                        p.start_pending = false;
                        let track = p.queue.pop_front().expect("front checked above");
                        self.halt_blocked_locked(gid, &mut p, track);
                        return;
                    }
                    Err(e) => {
                        let track = p.queue.pop_front().expect("front checked above");
                        warn!(error = %e, title = %track.title, "could not match track to a source");
                        self.emit(
                            gid,
                            pb::event::Kind::TrackError(pb::TrackError {
                                track: Some((&track).into()),
                                message: "could not start playback".into(),
                            }),
                        );
                    }
                }
            }
        })
    }

    /// Prepare the queue front in the background so an early skip only pays for opening the
    /// stream: match it when it has a search query, fetch its info JSON when missing or stale.
    /// At most one task per guild; its result is ignored if the front changed meanwhile.
    /// Caller holds the guild lock and calls this whenever the front may have changed.
    fn schedule_prepare(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        p.trim_infos();
        self.prefetch_front_locked(gid, p);
        if !self.prepare_enabled || p.preparing || p.start_pending {
            return;
        }
        if !p.queue.front().is_some_and(QueuedTrack::needs_prep) {
            return;
        }
        p.preparing = true;
        let this = self.clone();
        tokio::spawn(async move { this.prepare_front(gid).await });
    }

    async fn prepare_front(self: Arc<Self>, gid: u64) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        loop {
            let (id, query, url, duration_ms) = {
                let mut p = guild.lock().await;
                match p.queue.front().filter(|t| t.needs_prep()) {
                    Some(t) if !p.start_pending => (t.id, t.search_query.clone(), t.url.clone(), t.duration_ms),
                    _ => {
                        p.preparing = false;
                        return;
                    }
                }
            };

            // Neither step runs under the guild lock. `None` = failed.
            let (target, hit_channel) = match &query {
                Some(q) => match self.source.match_track(q, duration_ms).await.ok() {
                    Some(hit) => (Some(hit.url), hit.channel),
                    None => (None, String::new()),
                },
                None => (Some(url), String::new()),
            };
            let info = match &target {
                Some(url) => match self.source.cached_info(url) {
                    Some(info) => Some(info),
                    None => self.source.fetch_info(url).await.ok(),
                },
                None => None,
            };

            let mut p = guild.lock().await;
            let fail_fast = p.queue.front().is_some_and(|t| t.id == id && t.start_timeout.is_some());
            if info.is_none() && fail_fast && !self.source.blocked() {
                // Could never start in time: drop it now instead of when it is due.
                let track = p.queue.pop_front().expect("front checked above");
                if p.prefetched.as_ref().is_some_and(|pre| pre.track_id == id) {
                    p.drop_prefetch();
                }
                warn!(guild = gid, url = %track.url, "dropping a fail-fast track whose info could not be extracted");
                self.emit(
                    gid,
                    pb::event::Kind::TrackError(pb::TrackError {
                        track: Some((&track).into()),
                        message: "could not start playback".into(),
                    }),
                );
                self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
                p.trim_infos();
                self.prefetch_front_locked(gid, &mut p);
                continue;
            }
            if let Some(front) = p.queue.front_mut().filter(|t| t.id == id) {
                front.prepared = true;
                if let (Some(url), true) = (target, front.search_query.is_some()) {
                    front.url = url;
                    front.search_query = None;
                }
                front.meta.fill_empty(&SongMeta { channel: hit_channel, ..Default::default() });
                if let Some(i) = &info {
                    front.meta.fill_empty(&i.meta());
                }
                front.info = info;
            }
            // Its prefetch point may have passed while this was being prepared.
            self.prefetch_front_locked(gid, &mut p);
            // Loop: a changed front may need work too; an unchanged one no longer does.
        }
    }

    async fn try_take_paused_handle(
        self: &Arc<Self>,
        gid: u64,
        handle: TrackHandle,
        track: &QueuedTrack,
        offset_ms: u64,
        volume: f32,
        playable: &mut bool,
    ) -> Option<TrackHandle> {
        #[cfg(test)]
        if self.assume_paused_playable {
            self.attach_events(gid, &handle, track, offset_ms, true);
            *playable = true;
            let _ = handle.set_volume(volume);
            let _ = handle.play();
            return Some(handle);
        }

        let state = timeout(HANDLE_PROBE_TIMEOUT, handle.get_info()).await.ok().and_then(Result::ok)?;
        if !matches!(state.playing, PlayMode::Pause | PlayMode::Play) {
            let _ = handle.stop();
            return None;
        }
        // Attach WatchKind::Playable before checking ready state a second time so a
        // Preparing -> Playable transition cannot fall through the gap.
        self.attach_events(gid, &handle, track, offset_ms, true);
        let mut is_playable = matches!(state.ready, ReadyState::Playable);
        if !is_playable {
            is_playable = timeout(HANDLE_PROBE_TIMEOUT, handle.get_info())
                .await
                .ok()
                .and_then(Result::ok)
                .is_some_and(|s| matches!(s.ready, ReadyState::Playable));
        }
        *playable = is_playable;
        let _ = handle.set_volume(volume);
        let _ = handle.play();
        Some(handle)
    }

    /// Open `track` (reusing a prepared clip or prefetched handle when eligible) and make it current.
    async fn start_track(
        self: &Arc<Self>,
        gid: u64,
        p: &mut GuildPlayer,
        mut track: QueuedTrack,
        offset_ms: u64,
        reuse_prefetch: bool,
    ) -> Result<(), PlayerError> {
        let volume = p.volume as f32 / 100.0;
        let mut handle = None;
        let mut playable = false;
        p.prefetch_due = false;
        if track.info.is_none() {
            track.info = self.source.cached_info(&track.url);
        }
        if track.duration_ms == 0 {
            // Known only from the info: lets the prefetch be scheduled for this track too.
            track.duration_ms = track.info.as_ref().and_then(InfoJson::duration_ms).unwrap_or(0);
        }
        // Silence is dropped only when starting at the track's own cue (not after a seek).
        let opts = OpenOpts {
            loudnorm: p.loudnorm,
            skip_silence: track.cue.skip_silence && offset_ms == track.cue.start_ms,
        };
        track.cue = Cue::default(); // started: a replay (previous, loop) starts from the beginning

        if reuse_prefetch {
            if let Some(pre) = p.prefetched.take() {
                if prefetch_reusable(pre.track_id, pre.offset_ms, pre.opts, track.id, offset_ms, opts) {
                    if let Some(h) = self
                        .try_take_paused_handle(gid, pre.handle, &track, offset_ms, volume, &mut playable)
                        .await
                    {
                        info!(guild = gid, "using prefetched track");
                        handle = Some(h);
                    } else {
                        // The prefetched stream died (e.g. cached stream URL returned 403): drop
                        // the cached info so the fallback open extracts afresh from yt-dlp.
                        self.source.invalidate_info(&track.url);
                        track.info = None;
                    }
                } else {
                    let _ = pre.handle.stop();
                }
            }
        }

        let prefetched = handle.is_some();
        let handle = match handle {
            Some(h) => h,
            None => {
                let input = self
                    .source
                    .open(&track.url, offset_ms, track.info.as_ref(), opts)
                    .map_err(|e| {
                        warn!(error = %e, "failed to spawn audio process");
                        PlayerError::Stream
                    })?;
                let h = p.driver.play(Track::new(input).volume(volume));
                self.attach_events(gid, &h, &track, offset_ms, true);
                h
            }
        };

        let start_timeout = track.start_timeout.unwrap_or(START_TIMEOUT);
        self.spawn_start_watchdog(gid, handle.uuid(), start_timeout);
        p.current = Some(Current {
            // A fail-fast track gets no retry: skipping it quickly is the point.
            retried: track.start_timeout.is_some(),
            track,
            handle,
            reason: EndReason::Finished,
            error: None,
            offset_ms,
            started_at: Instant::now(),
            playable,
            prefetched,
            skip_silence: opts.skip_silence,
        });
        if playable {
            log_startup(gid, p);
        }
        Ok(())
    }

    /// After `start_timeout`, fail the track if it still has not become playable. A plain task,
    /// not a Songbird timed event: those may never fire for a track whose decoder died.
    fn spawn_start_watchdog(self: &Arc<Self>, gid: u64, uuid: Uuid, start_timeout: Duration) {
        let this = self.clone();
        tokio::spawn(async move {
            tokio::time::sleep(start_timeout).await;
            this.on_start_timeout(gid, uuid).await;
        });
    }

    async fn on_start_timeout(self: &Arc<Self>, gid: u64, uuid: Uuid) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        let mut p = guild.lock().await;
        let stalled = p.current.as_ref().is_some_and(|c| {
            let limit = c.track.start_timeout.unwrap_or(START_TIMEOUT);
            start_stalled(c.handle.uuid() == uuid, c.playable, c.started_at.elapsed(), limit)
        });
        if !stalled {
            return;
        }
        let cur = p.current.as_mut().expect("checked above");
        warn!(guild = gid, url = %cur.track.url, "track did not become playable in time, giving up");
        let _ = cur.handle.stop(); // its End event (if any) is ignored once it is no longer current
        cur.error = Some("could not start playback".to_string());
        cur.retried = true; // no retry loop on a stream that hangs
        self.finish_current_locked(gid, &mut p).await;
    }

    async fn on_track_playable(&self, gid: u64, uuid: Uuid) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        let mut p = guild.lock().await;
        if let Some(cur) = p.current.as_mut().filter(|c| c.handle.uuid() == uuid && !c.playable) {
            cur.playable = true;
            log_startup(gid, &mut p);
        }
    }

    /// End the current track as skipped. A track that never became playable (or whose handle is
    /// dead) may never deliver an End event, so it is finished right here; a late End event for
    /// it is ignored because it is no longer current.
    async fn skip_current_locked(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        let Some(cur) = p.current.as_mut() else {
            return;
        };
        cur.reason = EndReason::Skipped;
        let _ = cur.handle.stop();
        if current_is_dead(cur).await {
            self.finish_current_locked(gid, p).await;
        }
    }

    /// Stop the current track and everything else on the driver, then finish the current track as
    /// stopped (events, loop handling, advance) without waiting for an End event.
    async fn stop_everything_locked(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        p.drop_prefetch();
        if let Some(cur) = p.current.as_mut() {
            cur.reason = EndReason::Stopped;
            let _ = cur.handle.stop();
        }
        p.driver.stop();
        self.finish_current_locked(gid, p).await;
    }

    fn attach_events(
        self: &Arc<Self>,
        gid: u64,
        handle: &TrackHandle,
        track: &QueuedTrack,
        offset_ms: u64,
        schedule_prefetch: bool,
    ) {
        let uuid = handle.uuid();
        let mut kinds = vec![
            (WatchKind::End, Event::Track(TrackEvent::End)),
            (WatchKind::Error, Event::Track(TrackEvent::Error)),
            (WatchKind::Playable, Event::Track(TrackEvent::Playable)),
        ];
        if schedule_prefetch && track.duration_ms > 0 {
            let remaining = Duration::from_millis(track.duration_ms.saturating_sub(offset_ms));
            kinds.push((WatchKind::Prefetch, Event::Delayed(prefetch_delay(remaining))));
        }
        for (kind, event) in kinds {
            let watcher = TrackWatcher { music: self.clone(), guild_id: gid, uuid, kind };
            if let Err(e) = handle.add_event(event, watcher) {
                warn!(error = ?e, "failed to attach track event");
            }
        }
    }

    async fn on_prefetch(self: &Arc<Self>, gid: u64, uuid: Uuid) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        let mut p = guild.lock().await;
        if p.current.as_ref().map(|c| c.handle.uuid()) != Some(uuid) {
            return;
        }
        p.prefetch_due = true;
        self.prefetch_front_locked(gid, &mut p);
    }

    /// Once the current track reached its prefetch point, keep the queue front opened (paused):
    /// open it now, or again when the front changed since. Waits for a front that is still being
    /// prepared (its info makes the open cheaper); the preparation calls this when done.
    /// Caller holds the guild lock.
    fn prefetch_front_locked(&self, gid: u64, p: &mut GuildPlayer) {
        let Some(next) = self.prefetch_candidate(p) else {
            return;
        };
        p.drop_prefetch(); // opened for an earlier front
        let volume = p.volume as f32 / 100.0;
        let offset_ms = next.cue.start_ms;
        let opts = OpenOpts { loudnorm: p.loudnorm, skip_silence: next.cue.skip_silence };
        match self.source.open(&next.url, offset_ms, next.info.as_ref(), opts) {
            Ok(input) => {
                let handle = p.driver.play(Track::new(input).pause().volume(volume));
                // Songbird only parses a paused track's input once it is played: ready it now, so
                // taking the prefetched handle is instant instead of paying for the probe then.
                let _ = handle.make_playable();
                info!(guild = gid, title = %next.title, early = next.cue.open_early, "prefetching next track");
                p.prefetched = Some(Prefetched { track_id: next.id, handle, offset_ms, opts });
            }
            Err(e) => warn!(error = %e, "prefetch failed"),
        }
    }

    /// The queue front to open now for [`Self::prefetch_front_locked`], if any.
    fn prefetch_candidate(&self, p: &GuildPlayer) -> Option<QueuedTrack> {
        if p.current.is_none() || p.loop_mode == Loop::Track {
            return None;
        }
        let next = p.queue.front()?;
        if !p.prefetch_due && !next.cue.open_early {
            return None; // not yet: opened near the current track's end
        }
        if p.prefetched.as_ref().is_some_and(|pre| pre.track_id == next.id) {
            return None; // already open
        }
        if next.search_query.is_some() || (self.prepare_enabled && next.needs_prep()) {
            return None; // not matched to a source yet, or its info is on the way
        }
        Some(next.clone())
    }

    async fn on_track_error(&self, gid: u64, uuid: Uuid) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        let mut p = guild.lock().await;
        if let Some(cur) = p.current.as_mut().filter(|c| c.handle.uuid() == uuid) {
            let msg = if cur.playable { "playback failed" } else { "playback failed before becoming playable" };
            cur.error = Some(msg.to_string());
        }
    }

    async fn on_track_end(self: &Arc<Self>, gid: u64, uuid: Uuid) {
        let Some(guild) = self.existing_guild(gid) else {
            return;
        };
        let mut p = guild.lock().await;
        // Ignore stale events from a track that is no longer current (e.g. replaced by /seek).
        if p.current.as_ref().map(|c| c.handle.uuid()) != Some(uuid) {
            return;
        }
        // Songbird fires `End` before `Error` when a stream dies during probing/decoding, so
        // `on_track_error` has not run yet. A track that ends on its own before ever becoming
        // playable failed to start: mark it as an error so `finish_current_locked` retries once
        // and emits `TrackError` instead of `TrackEnded(FINISHED)`.
        if let Some(cur) = p.current.as_mut() {
            if cur.error.is_none() && cur.reason == EndReason::Finished && !cur.playable {
                cur.error = Some("playback failed before becoming playable".to_string());
            }
        }
        self.finish_current_locked(gid, &mut p).await;
    }

    /// Handle the end of the current track: retry a failed start once, emit the end/error event,
    /// apply the loop mode and start the next track. No-op without a current track.
    async fn finish_current_locked(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer) {
        let Some(cur) = p.current.take() else {
            return;
        };

        // The stored info may be what failed (expired or 403 stream URL): evict it from the source
        // caches before retrying (and even if we give up, so a later replay extracts afresh too).
        if cur.error.is_some() {
            self.source.invalidate_info(&cur.track.url);
        }

        // Failed right after starting (typically yt-dlp hiccuping): retry once, silently.
        if cur.error.is_some() && !cur.retried && cur.started_at.elapsed() < FAST_FAIL_WINDOW && !self.source.blocked() {
            warn!(guild = gid, title = %cur.track.title, "track failed at start, retrying once");
            let mut retry = cur.track.clone();
            retry.info = None;
            retry.cue = Cue { start_ms: cur.offset_ms, skip_silence: cur.skip_silence, open_early: false };
            match self.start_track(gid, p, retry, cur.offset_ms, false).await {
                Ok(()) => {
                    if let Some(c) = p.current.as_mut() {
                        c.retried = true;
                        if p.paused {
                            let _ = c.handle.pause();
                        }
                    }
                    return;
                }
                Err(e) => warn!(error = %e, "retry could not start"),
            }
        }

        if cur.error.is_some() && self.source.blocked() {
            p.drop_prefetch(); // opened from the same refused source
            self.halt_blocked_locked(gid, p, cur.track);
            return;
        }

        let info: pb::TrackInfo = (&cur.track).into();
        let errored = cur.error.is_some();
        p.last_finished_at = (!errored && cur.reason == EndReason::Finished).then(Instant::now);
        let kind = match cur.error {
            Some(message) => pb::event::Kind::TrackError(pb::TrackError { track: Some(info), message }),
            None => {
                let reason = match cur.reason {
                    EndReason::Finished => pb::track_ended::Reason::Finished,
                    EndReason::Skipped => pb::track_ended::Reason::Skipped,
                    EndReason::Stopped => pb::track_ended::Reason::Stopped,
                };
                pb::event::Kind::TrackEnded(pb::TrackEnded { track: Some(info), reason: reason as i32 })
            }
        };
        self.emit(gid, kind);

        let mode = p.loop_mode;
        if queue::requeue_after_end(&mut p.queue, mode, cur.reason, errored, cur.track) == Requeue::Front {
            p.drop_prefetch(); // queue front changed
        }
        self.advance_locked(gid, p).await;
    }

    /// YouTube refuses this server as a bot: report `track` as failed with [`BLOCKED_MESSAGE`],
    /// put it back first in the queue and stop there (adding or picking a track starts it again).
    /// Caller holds the guild lock; nothing is current.
    fn halt_blocked_locked(&self, gid: u64, p: &mut GuildPlayer, track: QueuedTrack) {
        warn!(guild = gid, title = %track.title, "YouTube is blocking this server: stopping playback, the track stays queued");
        self.emit(
            gid,
            pb::event::Kind::TrackError(pb::TrackError { track: Some((&track).into()), message: BLOCKED_MESSAGE.into() }),
        );
        p.current = None;
        p.paused = false;
        p.last_finished_at = None;
        p.queue.push_front(track);
        self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
    }

    // ---- controls --------------------------------------------------------------------------

    /// While the front track is still being matched (`start_pending`) it is treated as the
    /// current one: skipping drops it (loop mode applies as for any skipped track) and the
    /// matching task moves on to the new front.
    pub async fn skip(self: &Arc<Self>, guild_id: &str) -> Result<Option<QueuedTrack>, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        if p.start_pending && p.current.is_none() {
            if let Some(track) = p.queue.pop_front() {
                let mode = p.loop_mode;
                queue::requeue_after_end(&mut p.queue, mode, EndReason::Skipped, false, track.clone());
                self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
                return Ok(Some(track));
            }
        }
        match p.current.as_ref().map(|c| c.track.clone()) {
            Some(track) => {
                self.skip_current_locked(gid, &mut p).await;
                Ok(Some(track))
            }
            None => Ok(None),
        }
    }

    /// Clear everything: queue, pending start, start offset, prefetch and the current track (even
    /// a dead one that never reports an end). Always recovers the guild to idle.
    pub async fn stop(self: &Arc<Self>, guild_id: &str) -> Result<(), PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let had_queue = !p.queue.is_empty();
        let had_pending = p.start_pending;
        p.queue.clear();
        p.start_pending = false;
        p.start_offset = None;
        let had_current = p.current.is_some();
        self.stop_everything_locked(gid, &mut p).await; // emits TrackEnded and QueueEmpty
        if !had_current && (had_queue || had_pending) {
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
            self.emit(gid, pb::event::Kind::QueueEmpty(pb::QueueEmpty {}));
        }
        Ok(())
    }

    pub async fn set_paused(&self, guild_id: &str, paused: bool) -> Result<(), PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let cur = p.current.as_ref().ok_or(PlayerError::NothingPlaying)?;
        let _ = if paused { cur.handle.pause() } else { cur.handle.play() };
        if paused && !cur.playable {
            // Paused before Songbird got to parse it (a quiz round paused for its countdown): keep
            // readying it, so it sounds as soon as it is resumed.
            let _ = cur.handle.make_playable();
        }
        p.paused = paused;
        self.emit_state(gid, &p);
        Ok(())
    }

    pub async fn set_volume(&self, guild_id: &str, volume: u32) -> Result<(), PlayerError> {
        if volume > MAX_VOLUME {
            return Err(PlayerError::OutOfRange("volume must be between 0 and 150"));
        }
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        p.volume = volume;
        let v = volume as f32 / 100.0;
        if let Some(cur) = &p.current {
            let _ = cur.handle.set_volume(v);
        }
        if let Some(pre) = &p.prefetched {
            let _ = pre.handle.set_volume(v);
        }
        self.emit_state(gid, &p);
        Ok(())
    }

    pub async fn set_loop(&self, guild_id: &str, mode: pb::LoopMode) -> Result<(), PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        p.loop_mode = match mode {
            pb::LoopMode::LoopOff => Loop::Off,
            pb::LoopMode::LoopTrack => Loop::Track,
            pb::LoopMode::LoopQueue => Loop::Queue,
        };
        self.emit_state(gid, &p);
        Ok(())
    }

    pub async fn shuffle(self: &Arc<Self>, guild_id: &str) -> Result<(), PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        queue::shuffle(&mut p.queue, &mut rand::rng());
        p.drop_prefetch(); // queue front changed
        if p.queue.len() >= 2 {
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        }
        self.schedule_prepare(gid, &mut p);
        Ok(())
    }

    /// Remove every upcoming track (the current one keeps playing) and return them in order.
    /// A front track that is still being matched is effectively current, so it is kept.
    pub async fn clear_queue(self: &Arc<Self>, guild_id: &str) -> Result<Vec<QueuedTrack>, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let keep = usize::from(p.start_pending && p.current.is_none());
        let cleared: Vec<QueuedTrack> = p.queue.drain(keep..).collect();
        if !cleared.is_empty() {
            p.drop_prefetch(); // queue front changed
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        }
        Ok(cleared)
    }

    /// While a front track is still being matched, the moved track just becomes the new front and
    /// the matching task starts it (the old front stays queued behind it); remove/move treat the
    /// pending front as a normal queue entry and the task re-reads the front afterwards.
    ///
    /// Start the upcoming track at 1-based `position` now. It moves to the front and the current
    /// track ends as skipped, so the loop mode treats the current track exactly as for /skip
    /// (queue loop appends it to the back; track loop does not repeat a skipped track).
    pub async fn play_queued(self: &Arc<Self>, guild_id: &str, position: u32) -> Result<QueuedTrack, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let moved =
            queue::move_to(&mut p.queue, position, 1).ok_or(PlayerError::OutOfRange("no track at that position"))?;
        let track = p.queue[0].clone();
        if moved {
            p.drop_prefetch(); // queue front changed (a prefetch of position 1 stays valid)
        }
        if p.current.is_some() {
            self.skip_current_locked(gid, &mut p).await;
        } else {
            self.advance_locked(gid, &mut p).await;
        }
        if moved {
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        }
        self.schedule_prepare(gid, &mut p);
        Ok(track)
    }

    pub async fn remove(self: &Arc<Self>, guild_id: &str, position: u32) -> Result<QueuedTrack, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let removed = queue::remove_at(&mut p.queue, position)
            .ok_or(PlayerError::OutOfRange("no track at that position"))?;
        if position == 1 {
            p.drop_prefetch(); // queue front changed
        }
        self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        self.schedule_prepare(gid, &mut p);
        Ok(removed)
    }

    /// Move the upcoming track at 1-based `from` to 1-based `to` (others shift). Returns the moved
    /// track. Nothing is emitted when `from == to`.
    pub async fn move_track(self: &Arc<Self>, guild_id: &str, from: u32, to: u32) -> Result<QueuedTrack, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let changed = queue::move_to(&mut p.queue, from, to)
            .ok_or(PlayerError::OutOfRange("no track at that position"))?;
        let moved = p.queue[to as usize - 1].clone();
        if changed {
            if from == 1 || to == 1 {
                p.drop_prefetch(); // queue front changed
            }
            self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
            self.schedule_prepare(gid, &mut p);
        }
        Ok(moved)
    }

    pub async fn seek(self: &Arc<Self>, guild_id: &str, position_ms: u64) -> Result<(), PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        self.seek_locked(gid, &mut p, position_ms).await
    }

    async fn seek_locked(self: &Arc<Self>, gid: u64, p: &mut GuildPlayer, position_ms: u64) -> Result<(), PlayerError> {
        let cur = p.current.as_ref().ok_or(PlayerError::NothingPlaying)?;
        if cur.track.duration_ms > 0 && position_ms >= cur.track.duration_ms {
            return Err(PlayerError::OutOfRange("position is past the end of the track"));
        }
        let track = cur.track.clone();
        let old = cur.handle.clone();

        // The old handle's End event is ignored later because it is no longer current.
        let _ = old.stop();
        p.current = None;
        self.start_track(gid, p, track, position_ms, false).await?;
        p.paused = false;
        self.emit_state(gid, p);
        Ok(())
    }

    /// Spotify-style previous (see the proto). A track that is still being matched counts as the
    /// current one at position 0. Going back never touches the loop mode: the current track is
    /// put back in front of the queue and the end handler is bypassed.
    pub async fn previous(self: &Arc<Self>, guild_id: &str) -> Result<PreviousOutcome, PlayerError> {
        let (gid, guild) = self.guild_for(guild_id)?;
        let mut p = guild.lock().await;
        let pending = p.start_pending && p.current.is_none();
        let (position, current) = if pending {
            (0, p.queue.front().cloned().ok_or(PlayerError::NothingPlaying)?)
        } else {
            let cur = p.current.as_ref().ok_or(PlayerError::NothingPlaying)?;
            (position_ms(&p).await, cur.track.clone())
        };
        // The current track's own entry is on top of the history unless it is still pending.
        let before = p.history.len().saturating_sub(usize::from(!pending));
        if queue::previous_action(position, before > 0) == queue::PreviousAction::Restart {
            if !pending {
                self.seek_locked(gid, &mut p, 0).await?;
            }
            return Ok(PreviousOutcome { track: current, restarted: true });
        }

        let mut prev = queue::go_back(&mut p.history, !pending).expect("history checked above");
        prev.id = self.next_track_id.fetch_add(1, Ordering::Relaxed);
        prev.prepared = false;
        let back = if pending {
            None // already at the queue front
        } else {
            let cur = p.current.take().expect("checked above");
            // The old handle's End event is ignored later because it is no longer current.
            let _ = cur.handle.stop();
            self.emit(
                gid,
                pb::event::Kind::TrackEnded(pb::TrackEnded {
                    track: Some((&cur.track).into()),
                    reason: pb::track_ended::Reason::Skipped as i32,
                }),
            );
            let mut track = cur.track;
            track.prepared = false;
            Some(track)
        };
        let outcome = PreviousOutcome { track: prev.clone(), restarted: false };
        queue::queue_after_previous(&mut p.queue, back, prev);
        p.drop_prefetch(); // queue front changed
        self.advance_locked(gid, &mut p).await;
        self.emit(gid, pb::event::Kind::QueueChanged(pb::QueueChanged {}));
        self.schedule_prepare(gid, &mut p);
        Ok(outcome)
    }

    pub async fn queue(&self, guild_id: &str) -> Result<pb::QueueSnapshot, PlayerError> {
        let (_, guild) = self.guild_for(guild_id)?;
        let p = guild.lock().await;
        Ok(snapshot(&p).await)
    }

    /// Snapshot of every guild this process has touched, for bot-side reconciliation.
    pub async fn state(&self) -> pb::ServerState {
        let guilds: Vec<(u64, Arc<Mutex<GuildPlayer>>)> =
            self.guilds.lock().unwrap().iter().map(|(id, g)| (*id, g.clone())).collect();
        let mut out = Vec::with_capacity(guilds.len());
        for (id, guild) in guilds {
            let p = guild.lock().await;
            out.push(pb::GuildState {
                guild_id: id.to_string(),
                connected: p.connected,
                snapshot: Some(snapshot(&p).await),
            });
        }
        pb::ServerState {
            instance_id: self.instance_id.clone(),
            last_seq: self.seq.load(Ordering::Relaxed).saturating_sub(1),
            guilds: out,
        }
    }
}

async fn position_ms(p: &GuildPlayer) -> u64 {
    match &p.current {
        Some(c) if !c.playable => c.offset_ms, // still opening: the handle's position is meaningless
        Some(c) => match c.handle.get_info().await {
            Ok(state) => c.offset_ms + state.position.as_millis() as u64,
            Err(_) => c.offset_ms,
        },
        None => 0,
    }
}

/// A history entry: the track as it was matched, without the stored yt-dlp info.
fn history_entry(t: &QueuedTrack) -> QueuedTrack {
    QueuedTrack { info: None, prepared: false, cue: Cue::default(), ..t.clone() }
}

async fn snapshot(p: &GuildPlayer) -> pb::QueueSnapshot {
    let position_ms = position_ms(p).await;
    pb::QueueSnapshot {
        current: p.current.as_ref().map(|c| (&c.track).into()),
        upcoming: p.queue.iter().map(Into::into).collect(),
        paused: p.paused,
        position_ms,
        loop_mode: pb::LoopMode::from(p.loop_mode) as i32,
        volume: p.volume,
    }
}

#[derive(Clone, Copy)]
enum WatchKind {
    End,
    Error,
    Playable,
    Prefetch,
}

struct TrackWatcher {
    music: Arc<Music>,
    guild_id: u64,
    uuid: Uuid,
    kind: WatchKind,
}

#[async_trait]
impl EventHandler for TrackWatcher {
    async fn act(&self, ctx: &EventContext<'_>) -> Option<Event> {
        match self.kind {
            WatchKind::Error => {
                if let EventContext::Track(tracks) = ctx {
                    for (state, _) in *tracks {
                        if let PlayMode::Errored(e) = &state.playing {
                            warn!(guild = self.guild_id, error = %e, "track playback error");
                        }
                    }
                }
                self.music.on_track_error(self.guild_id, self.uuid).await;
            }
            WatchKind::End => self.music.on_track_end(self.guild_id, self.uuid).await,
            WatchKind::Prefetch => self.music.on_prefetch(self.guild_id, self.uuid).await,
            WatchKind::Playable => {
                self.music.on_track_playable(self.guild_id, self.uuid).await; // logs the startup time
            }
        }
        None
    }
}

#[cfg(test)]
mod tests {
    use crate::source::MAX_META_CHARS;
    use songbird::input::Input;

    use super::*;

    const GID: u64 = 42;

    fn music() -> Arc<Music> {
        let cfg = Config::from_sources(&|k| (k == "MUSIC_AUTH_TOKEN").then(|| "t".to_string()), None).unwrap();
        Music::build(cfg, false) // no background yt-dlp work in unit tests
    }

    fn track(m: &Music, n: u64) -> QueuedTrack {
        QueuedTrack {
            id: m.next_track_id.fetch_add(1, Ordering::Relaxed),
            title: format!("t{n}"),
            url: format!("https://example.com/{n}"),
            duration_ms: 1000,
            requested_by: "1".into(),
            thumbnail_url: None,
            search_query: None,
            info: None,
            meta: SongMeta::default(),
            prepared: false,
            start_timeout: None,
            cue: Cue::default(),
        }
    }

    /// A connected guild that is "playing" a silent in-memory track, with `queued` tracks upcoming.
    async fn playing_guild(m: &Arc<Music>, queued: u64) -> Arc<Mutex<GuildPlayer>> {
        let guild = m.guild(GID);
        {
            let mut p = guild.lock().await;
            p.connected = true;
            let handle = p.driver.play(Track::new(Input::from(vec![0u8; 16])));
            p.current = Some(Current {
                track: track(m, 0),
                handle,
                reason: EndReason::Finished,
                error: None,
                offset_ms: 0,
                started_at: Instant::now(),
                retried: false,
                playable: true,
                prefetched: false,
                skip_silence: false,
            });
            for n in 1..=queued {
                let t = track(m, n);
                p.queue.push_back(t);
            }
        }
        guild
    }

    /// Kinds of events emitted so far, oldest first.
    fn drain(rx: &mut broadcast::Receiver<pb::Event>) -> Vec<pb::event::Kind> {
        let mut out = Vec::new();
        while let Ok(ev) = rx.try_recv() {
            assert_eq!(ev.guild_id, GID.to_string());
            out.push(ev.kind.expect("event kind"));
        }
        out
    }

    fn is_queue_changed(k: &pb::event::Kind) -> bool {
        matches!(k, pb::event::Kind::QueueChanged(_))
    }

    #[test]
    fn resolve_limit_defaults_and_clamps() {
        assert_eq!(resolve_limit(0), 100);
        assert_eq!(resolve_limit(1), 1);
        assert_eq!(resolve_limit(250), 250);
        assert_eq!(resolve_limit(5000), 5000);
        assert_eq!(resolve_limit(1_000_000), 5000);
    }

    #[test]
    fn resolved_tracks_have_no_queue_fields() {
        let info = resolved_info(Resolved {
            title: "Song".into(),
            url: "https://www.youtube.com/watch?v=abc".into(),
            duration_ms: 12_000,
            thumbnail_url: Some("https://i.ytimg.com/vi/abc/mqdefault.jpg".into()),
            info: None,
            meta: SongMeta { artist: "Art".into(), channel: "Chan".into(), ..Default::default() },
        });
        assert_eq!((info.artist.as_str(), info.channel.as_str(), info.track_name.as_str()), ("Art", "Chan", ""));
        assert_eq!((info.id.as_str(), info.requested_by.as_str(), info.search_query.as_str()), ("", "", ""));
        assert_eq!(info.title, "Song");
        assert_eq!(info.duration_ms, 12_000);
        assert_eq!(info.thumbnail_url, "https://i.ytimg.com/vi/abc/mqdefault.jpg");
        let none = resolved_info(Resolved { title: "x".into(), url: "https://e.com/x".into(), duration_ms: 0, thumbnail_url: None, info: None, meta: SongMeta::default() });
        assert_eq!(none.thumbnail_url, "");
    }

    #[tokio::test]
    async fn resolve_rejects_keywords_and_non_http_urls() {
        let m = music();
        for q in ["lofi hip hop", "", "ftp://example.com/a", "file:///etc/passwd"] {
            let e = m.resolve(q, 0, false).await.unwrap_err();
            assert!(matches!(e, PlayerError::InvalidArgument(_)), "{q}: {e:?}");
        }
    }

    #[tokio::test]
    async fn enqueue_while_playing_emits_queue_changed() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let mut rx = m.subscribe();
        let tracks = vec![track(&m, 1)];
        let out = m.enqueue_locked(GID, &mut *guild.lock().await, tracks, 0, None, Placement::End).await.unwrap();
        assert_eq!((out.position, out.added), (1, 1));
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));
    }

    #[tokio::test]
    async fn playlist_enqueue_emits_queue_changed_once() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let mut rx = m.subscribe();
        let tracks = (1..=5).map(|n| track(&m, n)).collect();
        let out = m
            .enqueue_locked(GID, &mut *guild.lock().await, tracks, 0, Some("pl".into()), Placement::End)
            .await
            .unwrap();
        assert_eq!(out.added, 5);
        let events = drain(&mut rx);
        assert_eq!(events.iter().filter(|k| is_queue_changed(k)).count(), 1);
        assert_eq!(events.len(), 1);
    }

    #[tokio::test]
    async fn enqueue_that_hits_the_limit_emits_nothing() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let mut rx = m.subscribe();
        let mut p = guild.lock().await;
        let max = m.cfg.max_queue as u64;
        for n in 1..=max {
            let t = track(&m, n);
            p.queue.push_back(t);
        }
        let err = m.enqueue_locked(GID, &mut p, vec![track(&m, 999)], 0, None, Placement::End).await;
        assert!(matches!(err, Err(PlayerError::QueueFull)));
        assert!(drain(&mut rx).is_empty());
    }

    #[tokio::test]
    async fn shuffle_emits_queue_changed_only_with_two_or_more_tracks() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        let mut rx = m.subscribe();
        m.shuffle(&GID.to_string()).await.unwrap();
        assert!(drain(&mut rx).is_empty(), "one upcoming track cannot be reordered");

        guild.lock().await.queue.push_back(track(&m, 2));
        m.shuffle(&GID.to_string()).await.unwrap();
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));
    }

    #[tokio::test]
    async fn remove_emits_queue_changed_only_on_success() {
        let m = music();
        let _guild = playing_guild(&m, 2).await;
        let mut rx = m.subscribe();
        assert!(m.remove(&GID.to_string(), 9).await.is_err());
        assert!(drain(&mut rx).is_empty());

        m.remove(&GID.to_string(), 2).await.unwrap();
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));
    }

    #[tokio::test]
    async fn move_emits_queue_changed_once_only_when_the_order_changes() {
        let m = music();
        let guild = playing_guild(&m, 3).await;
        let mut rx = m.subscribe();
        assert!(m.move_track(&GID.to_string(), 1, 9).await.is_err());
        assert!(m.move_track(&GID.to_string(), 0, 1).await.is_err());
        m.move_track(&GID.to_string(), 2, 2).await.unwrap();
        assert!(drain(&mut rx).is_empty(), "failures and no-ops stay silent");

        let before: Vec<String> = guild.lock().await.queue.iter().map(|t| t.title.clone()).collect();
        m.move_track(&GID.to_string(), 3, 1).await.unwrap();
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));
        let after: Vec<String> = guild.lock().await.queue.iter().map(|t| t.title.clone()).collect();
        assert_eq!(after, vec![before[2].clone(), before[0].clone(), before[1].clone()]);
    }

    // ---- placement, EnqueueTracks, ClearQueue, PlayQueued ------------------------------------

    fn titles(p: &GuildPlayer) -> Vec<String> {
        p.queue.iter().map(|t| t.title.clone()).collect()
    }

    fn give_prefetch(p: &mut GuildPlayer, track_id: u64) {
        let handle = p.driver.play(Track::new(Input::from(vec![0u8; 16])).pause());
        p.prefetched = Some(Prefetched { track_id, handle, offset_ms: 0, opts: OpenOpts::default() });
    }

    fn info(title: &str, url: &str, query: &str) -> pb::TrackInfo {
        pb::TrackInfo {
            title: title.into(),
            url: url.into(),
            duration_ms: 200_000,
            requested_by: "7".into(),
            search_query: query.into(),
            ..Default::default()
        }
    }

    #[tokio::test]
    async fn next_inserts_before_the_upcoming_tracks_in_order() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let mut rx = m.subscribe();
        let mut p = guild.lock().await;
        let front = p.queue[0].id;
        give_prefetch(&mut p, front);
        let tracks = vec![track(&m, 10), track(&m, 11)];
        let out = m.enqueue_locked(GID, &mut p, tracks, 0, None, Placement::Next).await.unwrap();
        assert_eq!(titles(&p), ["t10", "t11", "t1", "t2"]);
        assert_eq!((out.position, out.added, out.first.title.as_str()), (1, 2, "t10"));
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Finished, "the current track is left alone");
        assert!(p.prefetched.is_none(), "the front changed");
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));
    }

    #[tokio::test]
    async fn now_inserts_in_front_and_ends_the_current_track_as_skipped() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let mut rx = m.subscribe();
        let mut p = guild.lock().await;
        let front = p.queue[0].id;
        give_prefetch(&mut p, front);
        let tracks = vec![track(&m, 10), track(&m, 11), track(&m, 12)];
        let out = m.enqueue_locked(GID, &mut p, tracks, 0, Some("pl".into()), Placement::Now).await.unwrap();
        assert_eq!(titles(&p), ["t10", "t11", "t12", "t1", "t2"], "playlist order is kept");
        assert_eq!((out.position, out.added), (0, 3));
        assert_eq!(out.playlist_title.as_deref(), Some("pl"));
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Skipped);
        assert!(p.prefetched.is_none());
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1, "one QueueChanged per call");
        assert!(is_queue_changed(&events[0]));
    }

    #[tokio::test]
    async fn end_keeps_appending_and_leaves_the_prefetch_alone() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let mut p = guild.lock().await;
        let front = p.queue[0].id;
        give_prefetch(&mut p, front);
        let out = m.enqueue_locked(GID, &mut p, vec![track(&m, 10)], 0, None, Placement::End).await.unwrap();
        assert_eq!(titles(&p), ["t1", "t2", "t10"]);
        assert_eq!(out.position, 3);
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Finished);
        assert!(p.prefetched.is_some());
    }

    #[tokio::test]
    async fn next_and_now_respect_the_queue_limit() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let mut rx = m.subscribe();
        let mut p = guild.lock().await;
        for n in 1..=m.cfg.max_queue as u64 {
            let t = track(&m, n);
            p.queue.push_back(t);
        }
        for placement in [Placement::Next, Placement::Now] {
            let err = m.enqueue_locked(GID, &mut p, vec![track(&m, 999)], 0, None, placement).await;
            assert!(matches!(err, Err(PlayerError::QueueFull)));
        }
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Finished, "a refused Now must not skip");
        assert!(drain(&mut rx).is_empty());
    }

    #[test]
    fn enqueue_input_becomes_queue_entries_with_fresh_ids() {
        let ids = AtomicU64::new(100);
        let mut raw = vec![
            info("  Song  ", "https://www.youtube.com/watch?v=abc", ""),
            info("Spotify song", "https://open.spotify.com/track/1", "artist song"),
        ];
        raw[0].id = "999".into();
        raw[0].thumbnail_url = "https://i.ytimg.com/vi/abc/mqdefault.jpg".into();
        let tracks = build_tracks(&raw, 10, &ids, None).unwrap();
        assert_eq!(tracks.iter().map(|t| t.id).collect::<Vec<_>>(), [100, 101], "client ids are ignored");
        assert_eq!(tracks[0].title, "Song");
        assert_eq!((tracks[0].duration_ms, tracks[0].requested_by.as_str()), (200_000, "7"));
        assert_eq!(tracks[0].search_query, None, "a playable url is trusted as it is");
        assert_eq!(tracks[0].thumbnail_url.as_deref(), Some("https://i.ytimg.com/vi/abc/mqdefault.jpg"));
        assert_eq!(tracks[1].search_query.as_deref(), Some("artist song"));
        assert_eq!(tracks[1].url, "https://open.spotify.com/track/1");
        let back: pb::TrackInfo = (&tracks[1]).into();
        assert_eq!(back.search_query, "artist song", "unmatched tracks keep their query when cleared");
    }

    #[test]
    fn client_meta_is_kept_trimmed_and_info_fills_only_gaps() {
        let ids = AtomicU64::new(1);
        let mut t = info("t", "https://example.com/a", "");
        t.artist = "  Spotify Artist ".into();
        t.track_name = "Spotify Song".into();
        let mut built = build_tracks(&[t], 10, &ids, None).unwrap().remove(0);
        assert_eq!(built.meta.artist, "Spotify Artist");
        let from_info = InfoJson::new(br#"{"artist":"YT Artist","track":"YT Song","album":"YT Album","channel":"YT Chan"}"#).meta();
        built.meta.fill_empty(&from_info);
        let back: pb::TrackInfo = (&built).into();
        assert_eq!(
            (back.artist.as_str(), back.track_name.as_str(), back.album.as_str(), back.channel.as_str()),
            ("Spotify Artist", "Spotify Song", "YT Album", "YT Chan")
        );
    }

    #[test]
    fn enqueue_input_is_validated() {
        let ids = AtomicU64::new(1);
        let ok = || info("t", "https://example.com/a", "");
        let bad = |t: pb::TrackInfo| matches!(build_tracks(&[t], 10, &ids, None), Err(PlayerError::InvalidArgument(_)));
        assert!(!bad(ok()));
        assert!(matches!(build_tracks(&[], 10, &ids, None), Err(PlayerError::InvalidArgument(_))), "empty request");
        assert!(
            matches!(build_tracks(&vec![ok(); 11], 10, &ids, None), Err(PlayerError::InvalidArgument(_))),
            "over max_queue"
        );
        assert!(build_tracks(&vec![ok(); 10], 10, &ids, None).is_ok());
        assert!(bad(info("", "https://example.com/a", "")), "empty title");
        assert!(bad(info("   ", "https://example.com/a", "")), "blank title");
        assert!(bad(info(&"x".repeat(MAX_TITLE_CHARS + 1), "https://example.com/a", "")), "long title");
        assert!(bad(info("t", "", "")), "neither url nor query");
        assert!(bad(info("t", "file:///etc/passwd", "")), "not http(s)");
        assert!(bad(info("t", "javascript:alert(1)", "")));
        assert!(bad(info("t", &format!("https://example.com/{}", "a".repeat(MAX_URL_BYTES)), "")), "long url");
        assert!(bad(info("t", "https://example.com/a", &"q".repeat(MAX_QUERY_CHARS + 1))), "long query");
        for set in [
            |t: &mut pb::TrackInfo, v: String| t.artist = v,
            |t: &mut pb::TrackInfo, v: String| t.track_name = v,
            |t: &mut pb::TrackInfo, v: String| t.album = v,
            |t: &mut pb::TrackInfo, v: String| t.channel = v,
        ] {
            let mut t = ok();
            set(&mut t, "x".repeat(MAX_META_CHARS));
            assert!(!bad(t.clone()), "meta at the cap is fine");
            set(&mut t, format!("  {}  ", "歌".repeat(MAX_META_CHARS + 1)));
            let built = build_tracks(&[t], 10, &ids, None).expect("over-long meta is truncated, not rejected");
            let m = &built[0].meta;
            for v in [&m.artist, &m.track_name, &m.album, &m.channel] {
                assert!(v.is_empty() || v.chars().count() == MAX_META_CHARS, "truncated to the cap");
            }
        }
        let mut long_user = ok();
        long_user.requested_by = "9".repeat(MAX_REQUESTED_BY_CHARS + 1);
        assert!(bad(long_user));
        // A query alone is fine (the url is only a link then), but a present url must be sane.
        assert!(!bad(info("t", "", "artist song")));
        assert!(bad(info("t", "nonsense", "artist song")));
    }

    #[test]
    fn enqueue_drops_thumbnails_outside_the_allow_list() {
        let ids = AtomicU64::new(1);
        for (url, kept) in [
            ("https://i.ytimg.com/vi/a/mqdefault.jpg", true),
            ("https://i1.sndcdn.com/artworks-a.jpg", true),
            ("https://i.scdn.co/image/ab67616d", true),
            ("http://i.ytimg.com/vi/a/mqdefault.jpg", false),
            ("https://evil.example/a.jpg", false),
            ("https://i.scdn.co.evil.example/a.jpg", false),
            ("data:image/png;base64,AAAA", false),
            ("", false),
        ] {
            let mut t = info("t", "https://example.com/a", "");
            t.thumbnail_url = url.into();
            let built = build_tracks(&[t], 10, &ids, None).unwrap();
            assert_eq!(built[0].thumbnail_url.is_some(), kept, "{url}");
            let back: pb::TrackInfo = (&built[0]).into();
            assert_eq!(back.thumbnail_url, if kept { url } else { "" });
        }
    }

    #[tokio::test]
    async fn enqueue_tracks_adds_without_resolving_and_reports_the_position() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        let mut rx = m.subscribe();
        let raw = [info("a", "https://example.com/a", ""), info("b", "", "artist b")];
        let out = m.enqueue_tracks(&GID.to_string(), &raw, Placement::End, " My list ", 0, 0).await.unwrap();
        assert_eq!((out.position, out.added, out.first.title.as_str()), (2, 2, "a"));
        assert_eq!(out.playlist_title.as_deref(), Some("My list"));
        assert_eq!(titles(&*guild.lock().await), ["t1", "a", "b"]);
        assert_eq!(drain(&mut rx).len(), 1);

        let err =
            m.enqueue_tracks(&GID.to_string(), &[info("", "https://example.com/a", "")], Placement::End, "", 0, 0).await;
        assert!(matches!(err, Err(PlayerError::InvalidArgument(_))));
        assert!(drain(&mut rx).is_empty(), "a rejected request changes nothing");
        assert_eq!(guild.lock().await.queue.len(), 3);

        guild.lock().await.connected = false;
        let err = m.enqueue_tracks(&GID.to_string(), &raw, Placement::End, "", 0, 0).await;
        assert!(matches!(err, Err(PlayerError::NotConnected)));
    }

    #[tokio::test]
    async fn clear_queue_returns_the_removed_tracks_in_order_and_emits_once() {
        let m = music();
        let guild = playing_guild(&m, 3).await;
        {
            let mut p = guild.lock().await;
            p.queue[1].search_query = Some("artist song".into());
            let front = p.queue[0].id;
            give_prefetch(&mut p, front);
        }
        let mut rx = m.subscribe();
        let cleared = m.clear_queue(&GID.to_string()).await.unwrap();
        assert_eq!(cleared.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["t1", "t2", "t3"]);
        let infos: Vec<pb::TrackInfo> = cleared.iter().map(Into::into).collect();
        assert_eq!(infos[1].search_query, "artist song");
        assert_eq!(infos[0].search_query, "");
        {
            let p = guild.lock().await;
            assert!(p.queue.is_empty());
            assert!(p.prefetched.is_none());
            assert!(p.current.is_some(), "the current track keeps playing");
            assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Finished);
        }
        let events = drain(&mut rx);
        assert_eq!(events.len(), 1);
        assert!(is_queue_changed(&events[0]));

        assert!(m.clear_queue(&GID.to_string()).await.unwrap().is_empty());
        assert!(drain(&mut rx).is_empty(), "nothing removed, nothing emitted");
    }

    #[tokio::test]
    async fn play_queued_moves_the_track_up_and_skips_the_current_one() {
        for mode in [Loop::Off, Loop::Track, Loop::Queue] {
            let m = music();
            let guild = playing_guild(&m, 3).await;
            guild.lock().await.loop_mode = mode;
            let mut rx = m.subscribe();
            let track = m.play_queued(&GID.to_string(), 3).await.unwrap();
            assert_eq!(track.title, "t3");
            let p = guild.lock().await;
            assert_eq!(
                titles(&p),
                ["t3", "t1", "t2"],
                "{mode:?}: the chosen track is first, the rest keep their order"
            );
            assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Skipped, "{mode:?}");
            let events = drain(&mut rx);
            assert_eq!(events.len(), 1, "{mode:?}");
            assert!(is_queue_changed(&events[0]));
        }
    }

    #[tokio::test]
    async fn play_queued_out_of_range_changes_nothing() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let mut rx = m.subscribe();
        for position in [0, 3, 99] {
            let err = m.play_queued(&GID.to_string(), position).await;
            assert!(matches!(err, Err(PlayerError::OutOfRange(_))), "{position}");
        }
        let p = guild.lock().await;
        assert_eq!(titles(&p), ["t1", "t2"]);
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Finished);
        assert!(drain(&mut rx).is_empty());
    }

    #[tokio::test]
    async fn play_queued_front_track_behaves_like_skip_and_keeps_its_prefetch() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let front = {
            let mut p = guild.lock().await;
            let front = p.queue[0].id;
            give_prefetch(&mut p, front);
            front
        };
        let mut rx = m.subscribe();
        let track = m.play_queued(&GID.to_string(), 1).await.unwrap();
        assert_eq!(track.id, front);
        let p = guild.lock().await;
        assert_eq!(p.prefetched.as_ref().map(|x| x.track_id), Some(front), "the prefetched track is the one starting");
        assert_eq!(p.current.as_ref().unwrap().reason, EndReason::Skipped);
        assert!(drain(&mut rx).is_empty(), "same as skip: TrackEnded/TrackStarted cover it");
    }

    #[tokio::test]
    async fn changes_to_the_queue_front_drop_the_prefetch_and_other_changes_do_not() {
        let m = music();
        let gid = GID.to_string();
        let guild = playing_guild(&m, 4).await;
        let arm = |guild: Arc<Mutex<GuildPlayer>>| async move {
            let mut p = guild.lock().await;
            let front = p.queue.front().map(|t| t.id).unwrap_or(0);
            give_prefetch(&mut p, front);
        };
        let armed = |guild: Arc<Mutex<GuildPlayer>>| async move { guild.lock().await.prefetched.is_some() };

        // Not the front: the prefetch stays.
        arm(guild.clone()).await;
        m.remove(&gid, 3).await.unwrap();
        m.move_track(&gid, 2, 3).await.unwrap();
        assert!(armed(guild.clone()).await);

        // The front: it goes.
        m.remove(&gid, 1).await.unwrap();
        assert!(!armed(guild.clone()).await, "remove at the front");
        arm(guild.clone()).await;
        m.move_track(&gid, 2, 1).await.unwrap();
        assert!(!armed(guild.clone()).await, "move to the front");
        arm(guild.clone()).await;
        m.shuffle(&gid).await.unwrap();
        assert!(!armed(guild.clone()).await, "shuffle");
        arm(guild.clone()).await;
        m.clear_queue(&gid).await.unwrap();
        assert!(!armed(guild.clone()).await, "clear");

        guild.lock().await.queue.extend([track(&m, 20), track(&m, 21)]);
        arm(guild.clone()).await;
        let out = m.enqueue_locked(GID, &mut *guild.lock().await, vec![track(&m, 30)], 0, None, Placement::Next).await;
        assert!(out.is_ok());
        assert!(!armed(guild.clone()).await, "insert at the front");
    }

    // ---- Previous, session history, start offset ---------------------------------------------

    #[tokio::test]
    async fn previous_with_nothing_playing_fails() {
        let m = music();
        let _ = m.guild(GID);
        assert!(matches!(m.previous(&GID.to_string()).await, Err(PlayerError::NothingPlaying)));
    }

    #[tokio::test]
    async fn previous_restart_cases_leave_history_and_queue_alone() {
        let m = music();
        // A pending front with no earlier track: nothing to do, reported as restarted.
        let guild = m.guild(GID);
        {
            let mut p = guild.lock().await;
            p.connected = true;
            let mut t = track(&m, 1);
            t.search_query = Some("q".into());
            p.queue.push_back(t);
            p.start_pending = true;
        }
        let mut rx = m.subscribe();
        let out = m.previous(&GID.to_string()).await.unwrap();
        assert!(out.restarted);
        assert_eq!(out.track.title, "t1");
        assert!(drain(&mut rx).is_empty());
        assert_eq!(guild.lock().await.queue.len(), 1);
    }

    #[tokio::test]
    async fn previous_before_a_pending_front_starts_the_last_played_track() {
        for mode in [Loop::Off, Loop::Track, Loop::Queue] {
            let m = music();
            let guild = m.guild(GID);
            let (old, next);
            {
                let mut p = guild.lock().await;
                p.connected = true;
                p.loop_mode = mode;
                old = track(&m, 1);
                queue::push_history(&mut p.history, history_entry(&track(&m, 0)), queue::HISTORY_MAX);
                queue::push_history(&mut p.history, history_entry(&old), queue::HISTORY_MAX);
                let mut t = track(&m, 2);
                t.search_query = Some("q".into());
                next = t.id;
                p.queue.push_back(t);
                p.queue.push_back(track(&m, 3));
                p.start_pending = true;
            }
            let mut rx = m.subscribe();
            let out = m.previous(&GID.to_string()).await.unwrap();
            assert!(!out.restarted);
            assert_eq!(out.track.title, "t1");
            assert_ne!(out.track.id, old.id, "the previous track gets a new queue id");
            let p = guild.lock().await;
            assert_eq!(titles(&p), ["t1", "t2", "t3"], "{mode:?}: nothing re-appended");
            assert_eq!(p.queue[1].id, next);
            assert_eq!(p.history.len(), 1, "the previous entry is popped; it is recorded again when it starts");
            let events = drain(&mut rx);
            assert_eq!(events.len(), 1, "{mode:?}");
            assert!(is_queue_changed(&events[0]));
        }
    }

    #[tokio::test]
    async fn previous_state_change_when_playing_puts_the_current_track_first() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        {
            let mut p = guild.lock().await;
            let cur = p.current.as_ref().unwrap().track.clone();
            // history: t9 played before the current t0, t0 is on top
            let before = track(&m, 9);
            queue::push_history(&mut p.history, history_entry(&before), queue::HISTORY_MAX);
            queue::push_history(&mut p.history, history_entry(&cur), queue::HISTORY_MAX);
            // A queued unmatched track keeps advance_inner from opening a real stream.
            p.queue.clear();
            let mut t = track(&m, 1);
            t.search_query = Some("q".into());
            p.queue.push_back(t);
            let prev = queue::go_back(&mut p.history, true).unwrap();
            assert_eq!(prev.title, "t9");
        }
    }

    #[tokio::test]
    async fn leave_voice_clears_the_history() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        guild.lock().await.history.push_back(track(&m, 5));
        m.leave_voice(&GID.to_string()).await.unwrap();
        assert!(guild.lock().await.history.is_empty());
    }

    #[tokio::test]
    async fn start_offset_applies_to_a_now_track_and_is_clamped() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        let mut t = track(&m, 10);
        t.duration_ms = 200_000;
        let id = t.id;
        {
            let mut p = guild.lock().await;
            m.enqueue_locked_at(GID, &mut p, vec![t.clone()], 0, None, Placement::Now, 90_000).await.unwrap();
            assert_eq!(p.start_offset, Some((id, 90_000)));
            m.enqueue_locked_at(GID, &mut p, vec![t.clone()], 0, None, Placement::Now, 250_000).await.unwrap();
            assert_eq!(p.start_offset, None, "past the end: start from 0");
        }
        // Not starting right away: ignored.
        let mut p = guild.lock().await;
        let first = track(&m, 11);
        m.enqueue_locked_at(GID, &mut p, vec![first], 0, None, Placement::End, 5_000).await.unwrap();
        assert_eq!(p.start_offset, None);
    }

    #[test]
    fn a_track_cue_is_taken_from_the_input_clamped_and_echoed() {
        let ids = AtomicU64::new(1);
        let mut raw = vec![info("a", "https://www.youtube.com/watch?v=a", ""), info("b", "https://www.youtube.com/watch?v=b", "")];
        raw[0].start_position_ms = 60_000;
        raw[0].skip_leading_silence = true;
        raw[0].open_early = true;
        raw[1].start_position_ms = 200_000; // the whole track (200 s) or more: from the start
        let tracks = build_tracks(&raw, 10, &ids, None).unwrap();
        assert_eq!(tracks[0].cue, Cue { start_ms: 60_000, skip_silence: true, open_early: true });
        assert_eq!(tracks[1].cue, Cue::default());
        let back: pb::TrackInfo = (&tracks[0]).into();
        assert_eq!((back.start_position_ms, back.skip_leading_silence, back.open_early), (60_000, true, true));
        assert_eq!(history_entry(&tracks[0]).cue, Cue::default(), "a replay starts from the beginning");
    }

    #[tokio::test]
    async fn an_open_early_front_is_opened_before_the_prefetch_point() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        let mut p = guild.lock().await;
        assert!(!p.prefetch_due);
        assert!(m.prefetch_candidate(&p).is_none(), "a plain front waits for the prefetch point");
        p.queue.front_mut().unwrap().cue = Cue { start_ms: 30_000, skip_silence: true, open_early: true };
        let next = m.prefetch_candidate(&p).expect("opened early");
        assert_eq!(next.cue.start_ms, 30_000);
        p.loop_mode = Loop::Track;
        assert!(m.prefetch_candidate(&p).is_none(), "single-track loop replays the current one");
    }

    #[tokio::test]
    async fn prepare_limits_the_batch_and_rejects_non_track_urls_without_yt_dlp() {
        let m = music();
        let too_many = vec!["https://www.youtube.com/watch?v=a".to_string(); MAX_PREPARE_URLS + 1];
        assert!(matches!(m.prepare(too_many).await, Err(PlayerError::InvalidArgument(_))));

        let urls = vec![
            "not a url".to_string(),
            "ftp://example.com/a".to_string(),
            "https://www.youtube.com/playlist?list=PL0123456789".to_string(),
        ];
        let out = m.prepare(urls.clone()).await.unwrap();
        assert_eq!(out.iter().map(|t| t.url.clone()).collect::<Vec<_>>(), urls, "one result per url, in order");
        assert!(out.iter().all(|t| !t.playable && t.track.is_none()));
        assert!(m.prepare(Vec::new()).await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn stored_info_is_kept_only_on_the_first_few_queued_tracks() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let mut p = guild.lock().await;
        for n in 1..=(INFO_KEEP as u64 + 4) {
            let mut t = track(&m, n);
            t.info = Some(InfoJson::new(b"{}"));
            t.prepared = true;
            p.queue.push_back(t);
        }
        p.trim_infos();
        for (i, t) in p.queue.iter().enumerate() {
            assert_eq!(t.info.is_some(), i < INFO_KEEP, "index {i}");
            assert_eq!(t.prepared, i < INFO_KEEP, "a trimmed track is prepared again later");
        }
    }

    #[test]
    fn background_preparation_targets_tracks_that_lack_fresh_info_or_a_match() {
        let m = music();
        let mut t = track(&m, 1);
        assert!(t.needs_prep(), "no info yet");
        t.info = Some(InfoJson::new(b"{}"));
        assert!(!t.needs_prep());
        t.info = None;
        t.prepared = true;
        assert!(!t.needs_prep(), "tried once already");
        t.search_query = Some("q".into());
        t.prepared = false;
        assert!(t.needs_prep(), "unmatched");
    }

    fn pb_limits(q: u32, ms: u64, pl: u32) -> pb::Limits {
        pb::Limits { max_queue: q, max_track_duration_ms: ms, max_playlist_tracks: pl }
    }

    #[test]
    fn set_limits_validates_and_replaces_the_limits() {
        let m = music();
        assert_eq!(m.limits().max_queue, 500);
        for bad in [
            pb_limits(0, 600_000, 100),
            pb_limits(5001, 600_000, 100),
            pb_limits(10, 59_999, 100),
            pb_limits(10, 86_400_001, 100),
            pb_limits(10, 600_000, 0),
            pb_limits(10, 600_000, 1001),
        ] {
            assert!(matches!(m.set_limits(&bad), Err(PlayerError::InvalidArgument(_))), "{bad:?}");
        }
        assert_eq!(m.limits().max_queue, 500, "a rejected request changes nothing");

        m.set_limits(&pb_limits(7, 120_000, 20)).unwrap();
        let l = m.limits();
        assert_eq!((l.max_queue, l.max_playlist_tracks, l.max_track_duration), (7, 20, Duration::from_secs(120)));
    }

    #[tokio::test]
    async fn a_lowered_queue_limit_applies_to_later_enqueues_without_trimming() {
        let m = music();
        let guild = playing_guild(&m, 5).await;
        m.set_limits(&pb_limits(5, 600_000, 100)).unwrap();
        let mut p = guild.lock().await;
        let err = m.enqueue_locked(GID, &mut p, vec![track(&m, 99)], 0, None, Placement::End).await;
        assert!(matches!(err, Err(PlayerError::QueueFull)));
        assert_eq!(p.queue.len(), 5, "existing queue is untouched");
        drop(p);

        m.set_limits(&pb_limits(6, 600_000, 100)).unwrap();
        let mut p = guild.lock().await;
        m.enqueue_locked(GID, &mut p, vec![track(&m, 99)], 0, None, Placement::End).await.unwrap();
        assert_eq!(p.queue.len(), 6);
    }

    #[tokio::test]
    async fn enqueue_tracks_batch_size_follows_the_runtime_queue_limit() {
        let m = music();
        playing_guild(&m, 0).await;
        m.set_limits(&pb_limits(2, 600_000, 100)).unwrap();
        let raw: Vec<_> = (0..3).map(|n| info(&format!("t{n}"), "https://example.com/a", "")).collect();
        let err = m.enqueue_tracks(&GID.to_string(), &raw, Placement::End, "", 0, 0).await;
        assert!(matches!(err, Err(PlayerError::InvalidArgument(_))));
        m.enqueue_tracks(&GID.to_string(), &raw[..2], Placement::End, "", 0, 0).await.unwrap();
    }

    #[test]
    fn the_playlist_cap_is_read_from_the_runtime_limits() {
        let m = music();
        assert_eq!(m.limits().max_playlist_tracks, 100);
        m.set_limits(&pb_limits(500, 600_000, 25)).unwrap();
        assert_eq!(m.limits().max_playlist_tracks, 25, "play() reads this at each call");
    }

    #[tokio::test]
    async fn loudnorm_is_per_guild_and_survives_leaving_voice() {
        let m = music();
        assert!(matches!(m.set_guild_options("0", true).await, Err(PlayerError::InvalidId(_))));
        // The guild entry is created when missing.
        m.set_guild_options(&GID.to_string(), true).await.unwrap();
        let guild = m.existing_guild(GID).expect("created");
        assert!(guild.lock().await.loudnorm);
        m.leave_voice(&GID.to_string()).await.unwrap();
        assert!(guild.lock().await.loudnorm, "kept across voice sessions");
        m.set_guild_options(&GID.to_string(), false).await.unwrap();
        assert!(!guild.lock().await.loudnorm);
        assert!(!m.guild(GID + 1).lock().await.loudnorm, "other guilds default to off");
    }

    #[test]
    fn a_prefetch_is_reused_only_for_the_same_track_offset_and_options() {
        let plain = OpenOpts::default();
        let norm = OpenOpts { loudnorm: true, skip_silence: false };
        let silence = OpenOpts { loudnorm: false, skip_silence: true };
        assert!(prefetch_reusable(1, 0, plain, 1, 0, plain));
        assert!(prefetch_reusable(1, 0, norm, 1, 0, norm));
        assert!(prefetch_reusable(1, 60_000, silence, 1, 60_000, silence), "opened at its cue");
        assert!(!prefetch_reusable(1, 0, plain, 1, 0, norm), "loudnorm was switched on meanwhile");
        assert!(!prefetch_reusable(1, 0, norm, 1, 0, plain), "loudnorm was switched off meanwhile");
        assert!(!prefetch_reusable(1, 0, plain, 2, 0, plain), "another track");
        assert!(!prefetch_reusable(1, 0, plain, 1, 5000, plain), "another offset needs a fresh open");
        assert!(!prefetch_reusable(1, 0, silence, 1, 0, plain), "opened with silence skipping");
    }

    // ---- stuck playback recovery ----------------------------------------------------------------

    #[test]
    fn the_start_watchdog_fires_only_for_a_current_track_that_never_became_playable() {
        let t = Duration::from_secs(20);
        let late = Duration::from_secs(21);
        assert!(start_stalled(true, false, late, t));
        assert!(start_stalled(true, false, t, t), "exactly at the timeout");
        assert!(
            !start_stalled(true, false, Duration::from_secs(5), t),
            "still has time"
        );
        assert!(!start_stalled(true, true, late, t), "became playable");
        assert!(
            !start_stalled(false, false, late, t),
            "another track is current now"
        );
    }

    /// Make the guild's current track look like one whose decoder died: never playable.
    async fn kill_current(guild: &Arc<Mutex<GuildPlayer>>) {
        guild.lock().await.current.as_mut().unwrap().playable = false;
    }

    #[tokio::test]
    async fn stop_recovers_a_guild_with_a_dead_current_track() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        kill_current(&guild).await;
        let mut rx = m.subscribe();
        {
            let mut p = guild.lock().await;
            let front = p.queue[0].id;
            give_prefetch(&mut p, front);
            p.start_offset = Some((front, 5000));
        }
        m.stop(&GID.to_string()).await.unwrap();
        let p = guild.lock().await;
        assert!(p.current.is_none() && p.queue.is_empty() && p.prefetched.is_none());
        assert!(!p.start_pending && p.start_offset.is_none());
        drop(p);
        let events = drain(&mut rx);
        assert!(matches!(
            &events[0],
            pb::event::Kind::TrackEnded(e) if e.reason == pb::track_ended::Reason::Stopped as i32
        ));
        assert!(events
            .iter()
            .any(|k| matches!(k, pb::event::Kind::QueueEmpty(_))));
    }

    #[tokio::test]
    async fn stop_clears_a_pending_start_and_a_queue_without_a_current_track() {
        let m = music();
        let guild = m.guild(GID);
        {
            let mut p = guild.lock().await;
            p.connected = true;
            p.start_pending = true;
            let t = track(&m, 1);
            p.start_offset = Some((t.id, 3000));
            p.queue.push_back(t);
        }
        let mut rx = m.subscribe();
        m.stop(&GID.to_string()).await.unwrap();
        let p = guild.lock().await;
        assert!(
            p.queue.is_empty()
                && !p.start_pending
                && p.start_offset.is_none()
                && p.current.is_none()
        );
        drop(p);
        let events = drain(&mut rx);
        assert!(events.iter().any(is_queue_changed));
        assert!(events
            .iter()
            .any(|k| matches!(k, pb::event::Kind::QueueEmpty(_))));
    }

    #[tokio::test]
    async fn skip_of_a_never_playable_current_track_advances_without_waiting_for_an_end_event() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        kill_current(&guild).await;
        let mut rx = m.subscribe();
        let old = guild.lock().await.current.as_ref().unwrap().handle.uuid();
        let skipped = m
            .skip(&GID.to_string())
            .await
            .unwrap()
            .expect("a track was current");
        assert_eq!(skipped.title, "t0");
        assert!(guild.lock().await.current.is_none());
        let events = drain(&mut rx);
        assert!(matches!(
            &events[0],
            pb::event::Kind::TrackEnded(e) if e.reason == pb::track_ended::Reason::Skipped as i32
        ));
        assert!(events
            .iter()
            .any(|k| matches!(k, pb::event::Kind::QueueEmpty(_))));
        // A late End event for the old handle changes nothing.
        m.on_track_end(GID, old).await;
        assert!(drain(&mut rx).is_empty());
    }

    #[tokio::test]
    async fn the_watchdog_fails_a_stalled_start_and_ignores_a_playable_one() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let uuid = guild.lock().await.current.as_ref().unwrap().handle.uuid();
        let mut rx = m.subscribe();

        m.on_start_timeout(GID, uuid).await; // playable: nothing happens
        assert!(guild.lock().await.current.is_some() && drain(&mut rx).is_empty());

        {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.playable = false;
            cur.started_at = Instant::now() - START_TIMEOUT - Duration::from_secs(1);
        }
        m.on_start_timeout(GID, Uuid::new_v4()).await; // some other track's watchdog
        assert!(guild.lock().await.current.is_some());

        m.on_start_timeout(GID, uuid).await;
        assert!(guild.lock().await.current.is_none());
        let events = drain(&mut rx);
        assert!(
            matches!(&events[0], pb::event::Kind::TrackError(e) if e.message == "could not start playback")
        );
    }

    #[tokio::test]
    async fn a_fail_fast_track_uses_its_own_start_timeout() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let uuid = {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.track.start_timeout = fast_fail_timeout(3_000);
            cur.playable = false;
            cur.started_at = Instant::now() - Duration::from_secs(4); // well within START_TIMEOUT
            cur.handle.uuid()
        };
        let mut rx = m.subscribe();
        m.on_start_timeout(GID, uuid).await;
        assert!(guild.lock().await.current.is_none());
        assert!(matches!(&drain(&mut rx)[0], pb::event::Kind::TrackError(_)));
    }

    #[test]
    fn a_start_timeout_of_zero_is_the_default_and_others_are_clamped() {
        assert_eq!(fast_fail_timeout(0), None);
        assert_eq!(fast_fail_timeout(1), Some(Duration::from_secs(1)));
        assert_eq!(fast_fail_timeout(3_000), Some(Duration::from_secs(3)));
        assert_eq!(fast_fail_timeout(u32::MAX), Some(START_TIMEOUT));
    }

    #[test]
    fn the_prefetch_is_lead_ahead_of_the_end_or_soon_for_short_tracks() {
        assert_eq!(prefetch_delay(Duration::from_secs(200)), Duration::from_secs(200) - PREFETCH_LEAD);
        assert_eq!(prefetch_delay(Duration::from_secs(19)), Duration::from_secs(1));
        assert_eq!(prefetch_delay(Duration::from_secs(1)), Duration::from_millis(500));
    }

    #[tokio::test]
    async fn once_due_the_prefetch_follows_the_queue_front() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let mut p = guild.lock().await;
        let front = p.queue.front().unwrap().id;
        assert!(m.prefetch_candidate(&p).is_none(), "not due yet");

        p.prefetch_due = true;
        assert_eq!(m.prefetch_candidate(&p).map(|t| t.id), Some(front));
        give_prefetch(&mut p, front);
        assert!(m.prefetch_candidate(&p).is_none(), "already open");

        // The front changed after the prefetch point: the new front is opened instead.
        let new_front = track(&m, 9);
        let new_id = new_front.id;
        p.queue.push_front(new_front);
        assert_eq!(m.prefetch_candidate(&p).map(|t| t.id), Some(new_id));

        p.loop_mode = Loop::Track;
        assert!(m.prefetch_candidate(&p).is_none(), "the current track repeats");
    }

    #[tokio::test]
    async fn leaving_voice_clears_a_dead_current_track() {
        let m = music();
        let guild = playing_guild(&m, 1).await;
        kill_current(&guild).await;
        m.leave_voice(&GID.to_string()).await.unwrap();
        let p = guild.lock().await;
        assert!(p.current.is_none() && p.queue.is_empty() && !p.connected);
    }

    #[tokio::test]
    async fn ending_before_playable_emits_track_error_even_before_error_event() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let uuid = {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.playable = false;
            cur.retried = true; // skip the automatic retry (no yt-dlp in unit tests)
            cur.handle.uuid()
        };
        let mut rx = m.subscribe();
        m.on_track_end(GID, uuid).await;
        let events = drain(&mut rx);
        assert!(matches!(&events[0], pb::event::Kind::TrackError(_)), "got {events:?}");
    }

    #[tokio::test]
    async fn error_before_playable_emits_startup_failure_message() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let uuid = {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.playable = false;
            cur.retried = true;
            cur.handle.uuid()
        };
        let mut rx = m.subscribe();
        m.on_track_error(GID, uuid).await;
        m.on_track_end(GID, uuid).await;
        let events = drain(&mut rx);
        assert!(
            matches!(&events[0], pb::event::Kind::TrackError(e) if e.message == "playback failed before becoming playable"),
            "got {events:?}"
        );
    }

    #[tokio::test]
    async fn a_failure_while_youtube_blocks_us_stops_and_keeps_the_track_first() {
        let m = music();
        let guild = playing_guild(&m, 2).await;
        let (uuid, failed) = {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.playable = false; // retried stays false: no retry while blocked
            (cur.handle.uuid(), cur.track.id)
        };
        m.source.block_for_test();
        let mut rx = m.subscribe();
        m.on_track_error(GID, uuid).await;
        m.on_track_end(GID, uuid).await;
        let events = drain(&mut rx);
        assert!(
            matches!(&events[..], [pb::event::Kind::TrackError(e), pb::event::Kind::QueueChanged(_)] if e.message == BLOCKED_MESSAGE),
            "got {events:?}"
        );
        let p = guild.lock().await;
        assert!(p.current.is_none(), "nothing else is started");
        assert_eq!(p.queue.iter().map(|t| t.id).collect::<Vec<_>>()[..1], [failed]);
        assert_eq!(p.queue.len(), 3, "no queued track was dropped");
    }

    #[tokio::test]
    async fn starting_without_info_while_youtube_blocks_us_keeps_the_track() {
        let m = music();
        let guild = m.guild(GID);
        guild.lock().await.connected = true;
        m.source.block_for_test();
        let mut rx = m.subscribe();
        let tracks = vec![track(&m, 1), track(&m, 2)];
        let first = tracks[0].id;
        m.enqueue_locked(GID, &mut *guild.lock().await, tracks, 0, None, Placement::End).await.unwrap();
        let events = drain(&mut rx);
        assert!(
            events.iter().any(|e| matches!(e, pb::event::Kind::TrackError(e) if e.message == BLOCKED_MESSAGE)),
            "got {events:?}"
        );
        let p = guild.lock().await;
        assert!(p.current.is_none());
        assert_eq!((p.queue.len(), p.queue.front().map(|t| t.id)), (2, Some(first)));
    }

    #[tokio::test]
    async fn error_after_playable_emits_playback_failed_message() {
        let m = music();
        let guild = playing_guild(&m, 0).await;
        let uuid = {
            let mut p = guild.lock().await;
            let cur = p.current.as_mut().unwrap();
            cur.playable = true;
            cur.retried = true;
            cur.handle.uuid()
        };
        let mut rx = m.subscribe();
        m.on_track_error(GID, uuid).await;
        m.on_track_end(GID, uuid).await;
        let events = drain(&mut rx);
        assert!(
            matches!(&events[0], pb::event::Kind::TrackError(e) if e.message == "playback failed"),
            "got {events:?}"
        );
    }
}
