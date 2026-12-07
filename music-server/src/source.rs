//! Audio source resolution via yt-dlp.
//!
//! Songbird's built-in `YoutubeDl` input gets 403 from YouTube (M0 finding), so playback
//! lets yt-dlp download and pipes its stdout into Songbird.
use std::{
    collections::HashMap,
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde::Deserialize;
use songbird::input::{ChildContainer, Input};
use tokio::{
    process::Command,
    sync::{OwnedSemaphorePermit, Semaphore},
    time::timeout,
};
use tracing::{info, warn};

use crate::{
    config::SharedLimits,
    cookies::{CookieCopy, Cookies},
    thumbnail::{self, Thumb},
};

const RESOLVE_TIMEOUT: Duration = Duration::from_secs(45);
/// How long a fetched yt-dlp info JSON is trusted: YouTube stream URLs inside it expire after
/// roughly six hours, so be conservative.
pub const INFO_TTL: Duration = Duration::from_secs(4 * 3600);
/// Search results looked at when matching a track (e.g. from Spotify) to a playable source.
const MATCH_RESULTS: usize = 5;
/// A match is "close enough" within this much of the wanted duration, or 10 %, whichever is larger.
const MATCH_TOLERANCE_MS: u64 = 15_000;

/// How long yt-dlp requests to YouTube stay paused after YouTube asked to "confirm you're not a
/// bot": more requests from the same address only keep the block going.
pub const BOT_CHECK_COOLDOWN: Duration = Duration::from_secs(15 * 60);

/// Whether yt-dlp output says YouTube is refusing this address as a bot ("Sign in to confirm
/// you're not a bot"; the apostrophe varies).
pub fn is_bot_check(stderr: &str) -> bool {
    stderr.contains("Sign in to confirm you") && stderr.contains("not a bot")
}

/// The YouTube bot-check cooldown, shared by every yt-dlp caller (and the stream threads).
#[derive(Clone, Default)]
struct BotCheck(Arc<Mutex<Option<Instant>>>);

impl BotCheck {
    fn active(&self) -> bool {
        self.0.lock().unwrap().is_some_and(|until| Instant::now() < until)
    }

    /// Look at yt-dlp's stderr; a bot check (re)starts the cooldown.
    fn note(&self, stderr: &str) {
        if !is_bot_check(stderr) {
            return;
        }
        let mut until = self.0.lock().unwrap();
        if !until.is_some_and(|u| Instant::now() < u) {
            warn!(cooldown_s = BOT_CHECK_COOLDOWN.as_secs(), "YouTube asked to confirm we are not a bot: pausing yt-dlp requests");
        }
        *until = Some(Instant::now() + BOT_CHECK_COOLDOWN);
    }
}

#[derive(Debug, thiserror::Error)]
pub enum SourceError {
    #[error("no results found")]
    NotFound,
    #[error("live streams are not supported")]
    Live,
    #[error("track is too long")]
    TooLong,
    #[error("source lookup failed")]
    Failed,
    /// YouTube is refusing this address as a bot; nothing is asked until [`BOT_CHECK_COOLDOWN`] passes.
    #[error("YouTube is temporarily blocking requests from this server")]
    Blocked,
}

/// The `yt-dlp -j` output of one track, kept so playback can skip a second extraction.
/// It holds signed stream URLs, so it is never logged (`Debug` prints no content).
#[derive(Clone)]
pub struct InfoJson {
    json: Arc<[u8]>,
    fetched_at: Instant,
}

impl InfoJson {
    pub(crate) fn new(json: &[u8]) -> Self {
        Self { json: json.into(), fetched_at: Instant::now() }
    }

    pub fn is_fresh(&self) -> bool {
        info_is_fresh(self.fetched_at.elapsed())
    }
}

impl InfoJson {
    /// Song metadata in this info; empty when the JSON cannot be parsed.
    pub fn meta(&self) -> SongMeta {
        SongMeta::from_info_line(&self.json)
    }

    /// The track duration in this info; `None` when unknown or unparseable.
    pub fn duration_ms(&self) -> Option<u64> {
        let secs = serde_json::from_slice::<YtDlpJson>(&self.json).ok()?.duration?;
        (secs > 0.0).then_some((secs * 1000.0) as u64)
    }

    /// Manual subtitle tracks in this info; empty when the JSON cannot be parsed.
    pub fn subtitles(&self) -> Vec<SubtitleTrack> {
        extract_subtitles(&self.json)
    }

    /// Whether this info offers an audio-only format, i.e. [`STREAM_FORMAT`] will not fall back
    /// to a format with video; `false` when the JSON cannot be parsed.
    pub fn has_audio_only(&self) -> bool {
        has_audio_only_format(&self.json)
    }
}

/// yt-dlp's `-f` for streaming. Audio only when there is one; otherwise a small format with
/// video, whose audio ffmpeg extracts. YouTube's "SABR-only" experiment leaves some accounts
/// (seen with cookies) with no audio-only format at all, only muxed or video-only ones.
const STREAM_FORMAT: &str = "bestaudio/best[height<=480]/best";

#[derive(Deserialize)]
struct FormatsJson {
    #[serde(default)]
    formats: Vec<FormatJson>,
}

#[derive(Deserialize)]
struct FormatJson {
    vcodec: Option<String>,
    acodec: Option<String>,
    url: Option<String>,
}

fn has_audio_only_format(json: &[u8]) -> bool {
    let Ok(info) = serde_json::from_slice::<FormatsJson>(json) else { return false };
    info.formats.iter().any(|f| {
        f.url.is_some()
            && f.vcodec.as_deref() == Some("none")
            && f.acodec.as_deref().is_some_and(|a| a != "none")
    })
}

/// Maximum number of subtitle tracks extracted per video.
pub const MAX_SUBTITLE_TRACKS: usize = 30;
const MAX_SUBTITLE_LANG_CHARS: usize = 20;
const MAX_SUBTITLE_NAME_CHARS: usize = 100;

/// One manual subtitle track from yt-dlp's `"subtitles"` field.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SubtitleTrack {
    pub lang: String,
    pub name: String,
    pub url: String,
    pub ext: String,
}

fn is_valid_timedtext_url(raw: &str) -> bool {
    let Ok(u) = url::Url::parse(raw.trim()) else {
        return false;
    };
    if u.scheme() != "https" {
        return false;
    }
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    if u.port().is_some_and(|p| p != 443) {
        return false;
    }
    let Some(host) = u.host_str() else {
        return false;
    };
    let host = host.to_ascii_lowercase();
    if !matches!(host.as_str(), "www.youtube.com" | "youtube.com" | "video.google.com") {
        return false;
    }
    let path = u.path();
    path.starts_with("/api/timedtext") || path.starts_with("/timedtext")
}

fn trim_cap(s: &str, max_chars: usize) -> String {
    s.trim().chars().take(max_chars).collect()
}

/// Extract manual subtitle tracks from `yt-dlp -j` output (`"subtitles"` only, never
/// `"automatic_captions"`). Picks `json3` over `vtt`, validates YouTube timedtext HTTPS URLs, and
/// caps at 30 tracks in deterministic language order.
pub fn extract_subtitles(info_json: &[u8]) -> Vec<SubtitleTrack> {
    let Ok(root) = serde_json::from_slice::<serde_json::Value>(info_json) else {
        return Vec::new();
    };
    let Some(subs) = root.get("subtitles").and_then(|v| v.as_object()) else {
        return Vec::new();
    };

    let mut tracks = Vec::new();
    for (raw_lang, entries_val) in subs {
        if tracks.len() >= MAX_SUBTITLE_TRACKS {
            break;
        }
        let lang = trim_cap(raw_lang, MAX_SUBTITLE_LANG_CHARS);
        if lang.is_empty() {
            continue;
        }
        let Some(entries) = entries_val.as_array() else {
            continue;
        };
        let mut best: Option<(u8, SubtitleTrack)> = None;
        for entry in entries {
            let Some(obj) = entry.as_object() else {
                continue;
            };
            let ext = obj.get("ext").and_then(|v| v.as_str()).map(str::trim).unwrap_or("");
            let rank = match ext {
                "json3" => 0,
                "vtt" => 1,
                _ => continue,
            };
            let raw_url = obj.get("url").and_then(|v| v.as_str()).unwrap_or("").trim();
            if !is_valid_timedtext_url(raw_url) {
                continue;
            }
            let raw_name = obj.get("name").and_then(|v| v.as_str()).unwrap_or("");
            let name = trim_cap(raw_name, MAX_SUBTITLE_NAME_CHARS);
            let name = if name.is_empty() { lang.clone() } else { name };
            let candidate = SubtitleTrack {
                lang: lang.clone(),
                name,
                url: raw_url.to_string(),
                ext: ext.to_string(),
            };
            if best.as_ref().is_none_or(|(best_rank, _)| rank < *best_rank) {
                best = Some((rank, candidate));
                if rank == 0 {
                    break;
                }
            }
        }
        if let Some((_, track)) = best {
            tracks.push(track);
        }
    }
    tracks
}

/// Longest value kept per metadata field (chars); the proto documents the same cap.
pub const MAX_META_CHARS: usize = 200;

/// Song metadata used for lyrics lookup. An empty string means unknown.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct SongMeta {
    pub artist: String,
    pub track_name: String,
    pub album: String,
    /// Uploader / channel name, the artist fallback when parsing a title.
    pub channel: String,
}

pub fn clean_meta(s: &str) -> String {
    s.trim().chars().take(MAX_META_CHARS).collect()
}

impl SongMeta {
    fn from_info(j: &YtDlpJson) -> Self {
        let artist = match j.artist.as_deref().map(str::trim) {
            Some(a) if !a.is_empty() => a.to_string(),
            _ => j.artists.iter().map(|a| a.trim()).filter(|a| !a.is_empty()).collect::<Vec<_>>().join(", "),
        };
        let channel = match j.channel.as_deref().map(str::trim) {
            Some(c) if !c.is_empty() => c,
            _ => j.uploader.as_deref().unwrap_or(""),
        };
        Self {
            artist: clean_meta(&artist),
            track_name: clean_meta(j.track.as_deref().unwrap_or("")),
            album: clean_meta(j.album.as_deref().unwrap_or("")),
            channel: clean_meta(channel),
        }
    }

    /// Derive the metadata from one `yt-dlp -j` line.
    pub fn from_info_line(line: &[u8]) -> Self {
        serde_json::from_slice::<YtDlpJson>(line).map(|j| Self::from_info(&j)).unwrap_or_default()
    }

    /// Take over `other`'s values for the fields that are still empty; set values always win.
    pub fn fill_empty(&mut self, other: &SongMeta) {
        for (mine, theirs) in [
            (&mut self.artist, &other.artist),
            (&mut self.track_name, &other.track_name),
            (&mut self.album, &other.album),
            (&mut self.channel, &other.channel),
        ] {
            if mine.is_empty() {
                mine.clone_from(theirs);
            }
        }
    }
}

impl std::fmt::Debug for InfoJson {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("InfoJson(..)")
    }
}

/// True while an info JSON of this age may still be used.
pub fn info_is_fresh(age: Duration) -> bool {
    age < INFO_TTL
}

/// Pick the search hit to play for a track of `duration_ms`: the one whose duration is closest,
/// provided it is within tolerance (15 s or 10 %, whichever is larger); otherwise the first hit.
/// Without a known duration the first hit wins.
pub fn pick_closest(hits: &[SearchHit], duration_ms: u64) -> Option<&SearchHit> {
    if duration_ms == 0 {
        return hits.first();
    }
    let tolerance = MATCH_TOLERANCE_MS.max(duration_ms / 10);
    hits.iter()
        .filter(|h| h.duration_ms > 0)
        .map(|h| (h.duration_ms.abs_diff(duration_ms), h))
        .filter(|(diff, _)| *diff <= tolerance)
        .min_by_key(|(diff, _)| *diff)
        .map(|(_, h)| h)
        .or_else(|| hits.first())
}

#[derive(Clone, Debug)]
pub struct Resolved {
    pub title: String,
    pub url: String,
    pub duration_ms: u64,
    /// Always a host on the thumbnail allow-list, or `None`.
    pub thumbnail_url: Option<String>,
    /// Present when the track was extracted with `yt-dlp -j` (not for flat playlist entries).
    pub info: Option<InfoJson>,
    /// Song metadata from the info JSON; empty for flat playlist entries.
    pub meta: SongMeta,
}

/// One keyword-search hit.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct SearchHit {
    pub id: String,
    pub title: String,
    pub url: String,
    pub duration_ms: u64,
    pub channel: String,
    pub thumbnail_url: Option<String>,
}

#[derive(Debug)]
pub struct Playlist {
    pub title: Option<String>,
    pub tracks: Vec<Resolved>,
    /// Entries dropped because they are private/deleted, live or too long.
    pub skipped: u32,
}

#[derive(Deserialize)]
struct FlatEntry {
    id: Option<String>,
    title: Option<String>,
    url: Option<String>,
    duration: Option<f64>,
    live_status: Option<String>,
    playlist_title: Option<String>,
    ie_key: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    channel: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    uploader: Option<String>,
    #[serde(default)]
    thumbnails: Vec<Thumb>,
}

/// True for URLs that name a whole playlist (YouTube `/playlist?list=`, SoundCloud `/sets/`).
/// A `watch?v=..&list=..` URL deliberately counts as a single video.
pub fn is_playlist_url(raw: &str) -> bool {
    let Ok(url) = url::Url::parse(raw) else {
        return false;
    };
    let Some(host) = url.host_str() else {
        return false;
    };
    let host = host.trim_start_matches("www.").trim_start_matches("m.");
    if host == "youtube.com" || host == "music.youtube.com" {
        return url.path() == "/playlist" && url.query_pairs().any(|(k, _)| k == "list");
    }
    if host == "soundcloud.com" {
        return url.path_segments().is_some_and(|mut s| s.any(|seg| seg == "sets"));
    }
    false
}

/// Readable fallback title for flat playlist entries that carry none (e.g. SoundCloud sets):
/// the last path segment, "world-on-fire-1" -> "world on fire 1".
fn title_from_url(raw: &str) -> String {
    url::Url::parse(raw)
        .ok()
        .and_then(|u| u.path_segments()?.rfind(|s| !s.is_empty()).map(str::to_owned))
        .map(|s| s.replace(['-', '_'], " "))
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| raw.to_string())
}

#[cfg(test)]
mod tests {
    use std::time::Duration;

    use super::{
        ffmpeg_args, has_audio_only_format, info_is_fresh, is_playlist_url, needs_ffmpeg, parse_related_output, parse_search_output,
        pick_closest, title_from_url, youtube_video_id, OpenOpts, SearchHit, INFO_TTL,
    };

    const PLAIN: OpenOpts = OpenOpts { loudnorm: false, skip_silence: false };
    const NORM: OpenOpts = OpenOpts { loudnorm: true, skip_silence: false };
    const SILENCE: OpenOpts = OpenOpts { loudnorm: false, skip_silence: true };
    const BOTH: OpenOpts = OpenOpts { loudnorm: true, skip_silence: true };

    const LIMIT: Duration = Duration::from_secs(3 * 3600);

    #[test]
    fn parses_search_lines_and_builds_youtube_thumbnails() {
        let out = br#"{"id":"7t3GuI_9YFw","title":"Horimiya OP","url":"https://www.youtube.com/watch?v=7t3GuI_9YFw","duration":288.0,"channel":"Anime","ie_key":"Youtube","thumbnails":[{"url":"https://evil.example/x.jpg","width":500}]}
{"id":"abcdef12345","title":"No channel","duration":null,"uploader":"Someone","ie_key":"Youtube"}
"#;
        let hits = parse_search_output(out, LIMIT);
        assert_eq!(hits.len(), 2);
        assert_eq!(hits[0].title, "Horimiya OP");
        assert_eq!(hits[0].duration_ms, 288_000);
        assert_eq!(hits[0].thumbnail_url.as_deref(), Some("https://i.ytimg.com/vi/7t3GuI_9YFw/mqdefault.jpg"));
        // Missing url falls back to the watch URL; missing channel falls back to uploader; unknown duration is 0.
        assert_eq!(hits[1].url, "https://www.youtube.com/watch?v=abcdef12345");
        assert_eq!(hits[1].channel, "Someone");
        assert_eq!(hits[1].duration_ms, 0);
    }

    #[test]
    fn drops_live_streams_overlong_tracks_garbage_and_entries_without_an_id() {
        let out = br#"{"id":"live0000001","title":"Live","live_status":"is_live","ie_key":"Youtube"}
{"id":"long0000001","title":"Ten hours","duration":36000,"ie_key":"Youtube"}
not json at all
{"title":"no id","duration":10}
{"id":"fine0000001","title":"Fine","duration":120,"ie_key":"Youtube"}
"#;
        let hits = parse_search_output(out, LIMIT);
        assert_eq!(hits.iter().map(|h| h.id.as_str()).collect::<Vec<_>>(), ["fine0000001"]);
    }

    #[test]
    fn detects_audio_only_formats() {
        let has = has_audio_only_format;
        assert!(has(br#"{"formats":[{"vcodec":"none","acodec":"opus","url":"u"},{"vcodec":"vp9","acodec":"none","url":"u"}]}"#));
        // SABR-only: video-only and muxed formats, plus audio-only ones without a URL.
        assert!(!has(br#"{"formats":[{"vcodec":"none","acodec":"opus"},{"vcodec":"vp9","acodec":"none","url":"u"},{"vcodec":"avc1","acodec":"mp4a.40.2","url":"u"}]}"#));
        assert!(!has(br#"{"formats":[{"vcodec":"none","acodec":"none","url":"u"}]}"#));
        assert!(!has(br#"{"title":"no formats"}"#));
        assert!(!has(b"not json"));
    }

    #[test]
    fn empty_output_means_no_hits() {
        assert!(parse_search_output(b"", LIMIT).is_empty());
    }

    #[test]
    fn derives_titles_from_urls() {
        assert_eq!(title_from_url("https://soundcloud.com/the-concept-band/world-on-fire-1"), "world on fire 1");
        assert_eq!(title_from_url("https://example.com/"), "https://example.com/");
    }

    #[test]
    fn extracts_youtube_video_ids() {
        let id = Some("dQw4w9WgXcQ".to_string());
        for u in [
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://youtube.com/watch?list=RDx&v=dQw4w9WgXcQ&t=5",
            "https://m.youtube.com/watch?v=dQw4w9WgXcQ",
            "https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=RDAMVMdQw4w9WgXcQ",
            "https://youtu.be/dQw4w9WgXcQ?si=abc",
            "https://www.youtube.com/shorts/dQw4w9WgXcQ",
        ] {
            assert_eq!(youtube_video_id(u), id, "{u}");
        }
    }

    #[test]
    fn non_youtube_video_urls_have_no_id() {
        for u in [
            "https://soundcloud.com/someone/a-track",
            "https://www.youtube.com/playlist?list=PL123",
            "https://www.youtube.com/watch?v=short",
            "https://www.youtube.com/watch",
            "https://example.com/watch?v=dQw4w9WgXcQ",
            "https://notyoutube.com/watch?v=dQw4w9WgXcQ",
            "lofi hip hop",
            "",
        ] {
            assert_eq!(youtube_video_id(u), None, "{u}");
        }
    }

    const MIX: &[u8] = br#"{"id":"seed0000001","title":"Seed","duration":200,"ie_key":"Youtube"}
{"id":"live0000001","title":"Live","live_status":"is_live","ie_key":"Youtube"}
{"id":"long0000001","title":"Ten hours","duration":36000,"ie_key":"Youtube"}
{"id":"mix00000001","title":"One","duration":180,"channel":"A","ie_key":"Youtube"}
{"id":"mix00000002","title":"Two","duration":190,"ie_key":"Youtube"}
{"id":"mix00000003","title":"Three","duration":170,"ie_key":"Youtube"}
"#;

    fn ids(hits: &[SearchHit]) -> Vec<&str> {
        hits.iter().map(|h| h.id.as_str()).collect()
    }

    #[test]
    fn related_output_drops_the_seed_live_and_long_entries_in_mix_order() {
        let hits = parse_related_output(MIX, "seed0000001", LIMIT, 10);
        assert_eq!(ids(&hits), ["mix00000001", "mix00000002", "mix00000003"]);
    }

    #[test]
    fn related_output_respects_the_limit_and_the_current_duration_cap() {
        assert_eq!(ids(&parse_related_output(MIX, "seed0000001", LIMIT, 2)), ["mix00000001", "mix00000002"]);
        assert_eq!(ids(&parse_related_output(MIX, "seed0000001", Duration::from_secs(175), 10)), ["mix00000003"]);
        assert!(parse_related_output(b"", "seed0000001", LIMIT, 10).is_empty());
    }

    #[test]
    fn ffmpeg_is_used_for_offsets_loudnorm_and_silence_skipping_only() {
        assert!(!needs_ffmpeg(0, PLAIN));
        assert!(needs_ffmpeg(1, PLAIN));
        assert!(needs_ffmpeg(0, NORM));
        assert!(needs_ffmpeg(0, SILENCE));
        assert!(needs_ffmpeg(5000, BOTH));
    }

    #[test]
    fn silence_removal_runs_before_loudnorm_in_one_filter_chain() {
        let pos = |args: &[String], a: &str| args.iter().position(|x| x == a);
        let silence = ffmpeg_args(0, SILENCE);
        let af = pos(&silence, "-af").expect("-af");
        assert!(silence[af + 1].starts_with("silenceremove=start_periods=1:"));
        assert!(af > pos(&silence, "-i").unwrap(), "the filter is an output option");

        let both = ffmpeg_args(30_000, BOTH);
        assert_eq!(both.iter().filter(|a| *a == "-af").count(), 1, "one chain, not two -af options");
        let chain = &both[pos(&both, "-af").unwrap() + 1];
        let (first, second) = chain.split_once(',').expect("two filters");
        assert!(first.starts_with("silenceremove=") && second.starts_with("loudnorm="));
    }

    #[test]
    fn ffmpeg_args_combine_offset_and_loudnorm() {
        let pos = |args: &[String], a: &str| args.iter().position(|x| x == a);

        let norm = ffmpeg_args(0, NORM);
        assert!(pos(&norm, "-ss").is_none());
        let af = pos(&norm, "-af").expect("-af");
        assert_eq!(norm[af + 1], "loudnorm=I=-16:TP=-1.5:LRA=11");
        assert!(af > pos(&norm, "-i").unwrap(), "the filter is an output option");

        let seek = ffmpeg_args(90_500, PLAIN);
        let ss = pos(&seek, "-ss").expect("-ss");
        assert_eq!(seek[ss + 1], "90.500");
        assert!(ss > pos(&seek, "-i").unwrap(), "-ss after -i uses output seeking on non-seekable pipe:0");
        assert!(pos(&seek, "-af").is_none());

        let both = ffmpeg_args(1000, NORM);
        assert!(pos(&both, "-ss").is_some() && pos(&both, "-af").is_some());
        assert_eq!(both.last().map(String::as_str), Some("pipe:1"));

        // Every ffmpeg variant outputs 48 kHz stereo, after the filter and before the muxer.
        for args in [&norm, &seek, &both] {
            let ar = pos(args, "-ar").expect("-ar");
            assert_eq!(args[ar + 1], "48000");
            let ac = pos(args, "-ac").expect("-ac");
            assert_eq!(args[ac + 1], "2");
            assert!(ar > pos(args, "-i").unwrap() && ar < pos(args, "-f").unwrap());
        }
        assert!(pos(&norm, "-ar").unwrap() > pos(&norm, "-af").unwrap(), "after the loudnorm filter");
    }

    #[test]
    fn recognizes_benign_ytdlp_broken_pipe_stderr() {
        assert!(super::is_benign_pipe_close("ERROR: unable to write data: [Errno 32] Broken pipe"));
        assert!(super::is_benign_pipe_close("BrokenPipeError: [Errno 32] Broken pipe"));
        assert!(super::is_benign_pipe_close("Exception ignored while flushing sys.stdout:"));
        assert!(!super::is_benign_pipe_close("ERROR: [youtube] abc: Video unavailable"));
    }

    fn hit(id: &str, secs: u64) -> SearchHit {
        SearchHit {
            id: id.into(),
            title: id.into(),
            url: format!("https://www.youtube.com/watch?v={id}"),
            duration_ms: secs * 1000,
            channel: String::new(),
            thumbnail_url: None,
        }
    }

    fn picked(hits: &[SearchHit], secs: u64) -> Option<&str> {
        pick_closest(hits, secs * 1000).map(|h| h.id.as_str())
    }

    #[test]
    fn match_prefers_the_duration_closest_to_the_wanted_one() {
        let hits = [hit("live-version", 300), hit("studio", 212), hit("slowed", 250)];
        assert_eq!(picked(&hits, 210), Some("studio"));
        // Closest wins even when an earlier hit is also within tolerance.
        let hits = [hit("a", 224), hit("b", 211)];
        assert_eq!(picked(&hits, 210), Some("b"));
        // Ties keep the search order.
        let hits = [hit("a", 205), hit("b", 215)];
        assert_eq!(picked(&hits, 210), Some("a"));
    }

    #[test]
    fn match_tolerance_is_15_seconds_or_10_percent() {
        // Short track: 15 s applies (10 % of 100 s would be 10 s).
        assert_eq!(picked(&[hit("far", 300), hit("near", 114)], 100), Some("near"));
        assert_eq!(picked(&[hit("far", 300), hit("out", 116)], 100), Some("far"), "16 s off is too far");
        // Long track: 10 % applies (10 % of 600 s is 60 s).
        assert_eq!(picked(&[hit("far", 100), hit("near", 655)], 600), Some("near"));
        assert_eq!(picked(&[hit("far", 100), hit("out", 661)], 600), Some("far"));
    }

    #[test]
    fn match_falls_back_to_the_first_hit() {
        let hits = [hit("first", 500), hit("second", 20)];
        assert_eq!(picked(&hits, 200), Some("first"));
        assert_eq!(picked(&hits, 0), Some("first"), "unknown duration");
        assert_eq!(picked(&[hit("unknown", 0), hit("other", 400)], 200), Some("unknown"));
        assert_eq!(picked(&[], 200), None);
    }

    #[test]
    fn match_ignores_hits_without_a_duration_when_a_close_one_exists() {
        let hits = [hit("unknown", 0), hit("close", 201)];
        assert_eq!(picked(&hits, 200), Some("close"));
    }

    #[test]
    fn info_json_expires_after_the_ttl() {
        assert!(info_is_fresh(Duration::ZERO));
        assert!(info_is_fresh(INFO_TTL - Duration::from_secs(1)));
        assert!(!info_is_fresh(INFO_TTL));
        assert!(!info_is_fresh(INFO_TTL + Duration::from_secs(1)));
    }

    #[test]
    fn info_json_debug_output_hides_the_content() {
        let info = super::InfoJson::new(br#"{"url":"https://rr1.googlevideo.com/signed"}"#);
        assert!(info.is_fresh());
        assert_eq!(format!("{info:?}"), "InfoJson(..)");
    }

    #[test]
    fn invalidate_info_drops_cached_info_from_both_caches() {
        let limits = crate::config::SharedLimits::new(crate::config::Limits {
            max_queue: 500,
            max_playlist_tracks: 100,
            max_track_duration: LIMIT,
        });
        let source = super::Source::new(1, limits, vec![], Default::default(), "ffmpeg".into());
        let url = "https://www.youtube.com/watch?v=YJfHuATJYsQ";
        let info = super::InfoJson::new(br#"{"title":"Test"}"#);
        source.keep_info(url, info.clone());
        source.cache.lock().unwrap().insert(
            "some query".into(),
            (
                std::time::Instant::now(),
                super::Resolved {
                    title: "Test".into(),
                    url: url.into(),
                    duration_ms: 1000,
                    thumbnail_url: None,
                    info: Some(info.clone()),
                    meta: super::SongMeta::default(),
                },
            ),
        );
        source.cache.lock().unwrap().insert(
            url.to_lowercase(),
            (
                std::time::Instant::now(),
                super::Resolved {
                    title: "Test".into(),
                    url: url.into(),
                    duration_ms: 1000,
                    thumbnail_url: None,
                    info: Some(info),
                    meta: super::SongMeta::default(),
                },
            ),
        );
        assert!(source.cached_info(url).is_some());

        source.invalidate_info(url);
        assert!(source.cached_info(url).is_none());
        assert!(source.cache.lock().unwrap().get("some query").unwrap().1.info.is_none());
    }

    #[test]
    fn detects_playlist_urls() {
        assert!(is_playlist_url("https://www.youtube.com/playlist?list=PL123"));
        assert!(is_playlist_url("https://music.youtube.com/playlist?list=OLAK5uy_x"));
        assert!(is_playlist_url("https://soundcloud.com/someone/sets/my-set"));
    }

    #[test]
    fn treats_other_urls_as_single_tracks() {
        assert!(!is_playlist_url("https://www.youtube.com/watch?v=abc&list=PL123"));
        assert!(!is_playlist_url("https://youtu.be/abc?list=PL123"));
        assert!(!is_playlist_url("https://soundcloud.com/someone/a-track"));
        assert!(!is_playlist_url("lofi hip hop"));
        assert!(!is_playlist_url("https://example.com/playlist?list=1"));
    }
}

#[cfg(test)]
mod bot_check_tests {
    use super::{is_bot_check, BotCheck};

    #[test]
    fn recognizes_youtube_bot_checks() {
        assert!(is_bot_check("ERROR: [youtube] lVyKLLW3NB0: Sign in to confirm you’re not a bot. This helps protect our community."));
        assert!(is_bot_check("ERROR: [youtube] x: Sign in to confirm you're not a bot"));
        assert!(!is_bot_check("ERROR: [youtube] x: Sign in to confirm your age"));
        assert!(!is_bot_check("ERROR: [youtube] x: Video unavailable"));
    }

    #[test]
    fn a_bot_check_starts_the_cooldown_and_other_errors_do_not() {
        let check = BotCheck::default();
        check.note("ERROR: [youtube] x: Video unavailable");
        assert!(!check.active());
        check.note("ERROR: [youtube] x: Sign in to confirm you're not a bot");
        assert!(check.active());
    }

    #[test]
    fn ytdlp_commands_carry_the_extra_args_and_the_cookie_copy() {
        let limits = crate::config::SharedLimits::new(crate::config::Limits {
            max_queue: 500,
            max_playlist_tracks: 100,
            max_track_duration: std::time::Duration::from_secs(3600),
        });
        let src = std::env::temp_dir().join(format!("dcdj-src-{}.txt", uuid::Uuid::new_v4()));
        std::fs::write(&src, "x").unwrap();
        let cookies = crate::cookies::Cookies::new(Some(src.clone()));
        let source = super::Source::new(1, limits, vec!["--extra".into()], cookies, "ffmpeg".into());
        let args = |copy: Option<&crate::cookies::CookieCopy>| -> Vec<String> {
            source.ytdlp(copy).as_std().get_args().map(|a| a.to_string_lossy().into_owned()).collect()
        };

        assert_eq!(args(None), ["--use-extractors", "default,-generic", "--extra"]);
        let copy = source.cookies.snapshot().unwrap();
        let with = args(Some(&copy));
        assert_eq!(with[..4], ["--use-extractors", "default,-generic", "--extra", "--cookies"]);
        assert_ne!(std::path::PathBuf::from(&with[4]), src, "yt-dlp gets a copy, never the original");
        std::fs::remove_file(&src).unwrap();
    }
}

#[cfg(test)]
mod meta_tests {
    use super::{InfoJson, SongMeta, MAX_META_CHARS};

    fn meta(json: &str) -> SongMeta {
        SongMeta::from_info_line(json.as_bytes())
    }

    #[test]
    fn artist_field_wins_over_artists_list() {
        let m = meta(r#"{"artist":"A, B","artists":["X"],"track":"Song","album":"Alb"}"#);
        assert_eq!((m.artist.as_str(), m.track_name.as_str(), m.album.as_str()), ("A, B", "Song", "Alb"));
    }

    #[test]
    fn artists_list_is_joined_when_artist_is_missing_or_blank() {
        assert_eq!(meta(r#"{"artists":["A","B"]}"#).artist, "A, B");
        assert_eq!(meta(r#"{"artist":"  ","artists":["A"," B "]}"#).artist, "A, B");
    }

    #[test]
    fn channel_falls_back_to_uploader() {
        assert_eq!(meta(r#"{"channel":"Chan","uploader":"Up"}"#).channel, "Chan");
        assert_eq!(meta(r#"{"channel":"","uploader":"Up"}"#).channel, "Up");
        assert_eq!(meta(r#"{"uploader":"Up"}"#).channel, "Up");
    }

    #[test]
    fn null_or_mistyped_fields_do_not_fail_the_parse() {
        assert_eq!(meta(r#"{"artists":null}"#), SongMeta::default());
        assert_eq!(meta(r#"{"artists":["A",null,"B"]}"#).artist, "A, B");
        assert_eq!(meta(r#"{"artist":123,"track":null}"#), SongMeta::default());
        let y: super::YtDlpJson = serde_json::from_str(
            r#"{"title":"T","webpage_url":"https://x/y","duration":5.0,"artists":null,"artist":123,"track":null,"album":[],"channel":false}"#,
        )
        .unwrap();
        assert_eq!((y.title.as_deref(), y.webpage_url.as_deref(), y.duration), (Some("T"), Some("https://x/y"), Some(5.0)));
    }

    #[test]
    fn missing_fields_and_bad_json_give_empty_meta() {
        assert_eq!(meta(r#"{"title":"x"}"#), SongMeta::default());
        assert_eq!(meta("not json"), SongMeta::default());
    }

    #[test]
    fn values_are_trimmed_and_capped_by_chars() {
        let long = "歌".repeat(MAX_META_CHARS + 50);
        let m = meta(&format!(r#"{{"track":"  {long}  ","album":"  Alb  "}}"#));
        assert_eq!(m.track_name.chars().count(), MAX_META_CHARS);
        assert_eq!(m.album, "Alb");
    }

    #[test]
    fn info_json_exposes_its_meta() {
        let info = InfoJson::new(br#"{"track":"T","uploader":"U"}"#);
        assert_eq!(info.meta(), SongMeta { track_name: "T".into(), channel: "U".into(), ..Default::default() });
    }

    #[test]
    fn fill_empty_keeps_set_values() {
        let mut mine = SongMeta { artist: "Mine".into(), ..Default::default() };
        let theirs = SongMeta { artist: "Theirs".into(), track_name: "T".into(), album: "A".into(), channel: "C".into() };
        mine.fill_empty(&theirs);
        assert_eq!(mine, SongMeta { artist: "Mine".into(), track_name: "T".into(), album: "A".into(), channel: "C".into() });
    }
}

#[cfg(test)]
mod subtitle_tests {
    use super::{extract_subtitles, InfoJson, SubtitleTrack, MAX_SUBTITLE_TRACKS};

    #[test]
    fn prefers_json3_over_vtt_and_ignores_automatic_captions() {
        let json = br#"{
            "subtitles": {
                "en": [
                    {"ext": "srt", "url": "https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=srt", "name": "English"},
                    {"ext": "vtt", "url": "https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=vtt", "name": "English"},
                    {"ext": "json3", "url": "https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=json3", "name": "English"}
                ],
                "ja": [
                    {"ext": "vtt", "url": "https://youtube.com/timedtext?v=abc&lang=ja&fmt=vtt"}
                ]
            },
            "automatic_captions": {
                "es": [
                    {"ext": "json3", "url": "https://www.youtube.com/api/timedtext?v=abc&lang=es&fmt=json3", "name": "Spanish (auto)"}
                ]
            }
        }"#;
        let tracks = extract_subtitles(json);
        assert_eq!(
            tracks,
            vec![
                SubtitleTrack {
                    lang: "en".into(),
                    name: "English".into(),
                    url: "https://www.youtube.com/api/timedtext?v=abc&lang=en&fmt=json3".into(),
                    ext: "json3".into(),
                },
                SubtitleTrack {
                    lang: "ja".into(),
                    name: "ja".into(),
                    url: "https://youtube.com/timedtext?v=abc&lang=ja&fmt=vtt".into(),
                    ext: "vtt".into(),
                },
            ]
        );
    }

    #[test]
    fn rejects_non_https_and_untrusted_timedtext_urls() {
        let json = br#"{
            "subtitles": {
                "bad-scheme": [{"ext": "json3", "url": "http://www.youtube.com/api/timedtext?v=1"}],
                "bad-host": [{"ext": "json3", "url": "https://evil.example/api/timedtext?v=1"}],
                "bad-path": [{"ext": "json3", "url": "https://www.youtube.com/watch?v=1"}],
                "userinfo": [{"ext": "json3", "url": "https://user@evil.example/api/timedtext?v=1"}],
                "userinfo-yt": [{"ext": "json3", "url": "https://user@www.youtube.com/api/timedtext?v=1"}],
                "bad-port": [{"ext": "json3", "url": "https://www.youtube.com:8443/api/timedtext?v=1"}],
                "good-google": [
                    {"ext": "json3", "url": "https://evil.example/api/timedtext?v=1"},
                    {"ext": "vtt", "url": "https://video.google.com/timedtext?v=1", "name": "  Google VTT  "}
                ]
            }
        }"#;
        let tracks = extract_subtitles(json);
        assert_eq!(
            tracks,
            vec![SubtitleTrack {
                lang: "good-google".into(),
                name: "Google VTT".into(),
                url: "https://video.google.com/timedtext?v=1".into(),
                ext: "vtt".into(),
            }]
        );
    }

    #[test]
    fn caps_tracks_at_30_and_truncates_lang_and_name() {
        let mut subs = serde_json::Map::new();
        for i in 0..35 {
            let lang = format!("lang-{i:02}");
            subs.insert(
                lang.clone(),
                serde_json::json!([{
                    "ext": "json3",
                    "url": format!("https://www.youtube.com/api/timedtext?lang={lang}"),
                    "name": "字".repeat(120)
                }]),
            );
        }
        subs.insert(
            "very-long-language-code-exceeding-twenty".into(),
            serde_json::json!([{
                "ext": "json3",
                "url": "https://www.youtube.com/api/timedtext?lang=long",
                "name": ""
            }]),
        );
        let bytes = serde_json::to_vec(&serde_json::json!({ "subtitles": subs })).unwrap();
        let tracks = extract_subtitles(&bytes);
        assert_eq!(tracks.len(), MAX_SUBTITLE_TRACKS);
        assert_eq!(tracks[0].name.chars().count(), 100);
        assert!(tracks.iter().all(|t| t.lang.chars().count() <= 20));
    }

    #[test]
    fn handles_malformed_or_missing_subtitles_leniently() {
        assert!(extract_subtitles(b"not json").is_empty());
        assert!(extract_subtitles(b"{}").is_empty());
        assert!(extract_subtitles(br#"{"subtitles": null}"#).is_empty());
        assert!(extract_subtitles(br#"{"subtitles": []}"#).is_empty());
        assert!(extract_subtitles(br#"{"subtitles": {"en": null, "   ": [{"ext":"json3","url":"https://www.youtube.com/api/timedtext"}], "ja": [123, {"ext": "json3", "url": null}]}}"#).is_empty());

        let info = InfoJson::new(br#"{"subtitles": {"en": [{"ext": "json3", "url": "https://www.youtube.com/api/timedtext?v=1"}]}}"#);
        assert_eq!(info.subtitles().len(), 1);
    }
}

/// Lenient string field: null or a non-string becomes `None` instead of failing the whole parse.
fn lenient_string<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<String>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::String(s) => Some(s),
        _ => None,
    })
}

/// Lenient string list: null, a non-array or non-string elements are skipped.
fn lenient_strings<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    Ok(match serde_json::Value::deserialize(d)? {
        serde_json::Value::Array(items) => items
            .into_iter()
            .filter_map(|v| match v {
                serde_json::Value::String(s) => Some(s),
                _ => None,
            })
            .collect(),
        _ => Vec::new(),
    })
}

#[derive(Deserialize)]
struct YtDlpJson {
    title: Option<String>,
    webpage_url: Option<String>,
    original_url: Option<String>,
    duration: Option<f64>,
    is_live: Option<bool>,
    id: Option<String>,
    extractor_key: Option<String>,
    thumbnail: Option<String>,
    #[serde(default)]
    thumbnails: Vec<Thumb>,
    #[serde(default, deserialize_with = "lenient_string")]
    artist: Option<String>,
    #[serde(default, deserialize_with = "lenient_strings")]
    artists: Vec<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    track: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    album: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    channel: Option<String>,
    #[serde(default, deserialize_with = "lenient_string")]
    uploader: Option<String>,
}

#[derive(Clone)]
pub struct Source {
    permits: Arc<Semaphore>,
    /// Background work (`Warm`, background `Resolve`) holds this as well: one yt-dlp at a time.
    bg_permits: Arc<Semaphore>,
    /// Info JSON extracted ahead of time by [`Source::warm`], keyed like the resolve cache.
    info_cache: Arc<Mutex<HashMap<String, InfoJson>>>,
    limits: SharedLimits,
    extra_args: Arc<Vec<String>>,
    cookies: Cookies,
    ffmpeg_path: Arc<String>,
    cache: Arc<Mutex<HashMap<String, (Instant, Resolved)>>>,
    subtitles_cache: SubtitlesCache,
    search_cache: SearchCache,
    related_cache: SearchCache,
    ytdlp_version: Arc<Mutex<String>>,
    bot_check: BotCheck,
}

type SearchCache = Arc<Mutex<HashMap<String, (Instant, Vec<SearchHit>)>>>;
type SubtitlesCache = Arc<Mutex<HashMap<String, (Instant, Vec<SubtitleTrack>)>>>;

const CACHE_TTL: Duration = Duration::from_secs(600);
const CACHE_MAX_ENTRIES: usize = 256;
const SEARCH_CACHE_TTL: Duration = Duration::from_secs(300);
pub const MAX_SEARCH_RESULTS: usize = 10;
const DEFAULT_SEARCH_RESULTS: usize = 5;
pub const MAX_RELATED_RESULTS: usize = 25;
const DEFAULT_RELATED_RESULTS: usize = 10;
const RELATED_CACHE_TTL: Duration = Duration::from_secs(600);
/// Mix entries fetched beyond the wanted count: the seed itself and unplayable entries get dropped.
const RELATED_EXTRA: usize = 5;

/// Goes before the configured extra args on every yt-dlp run. The generic extractor fetches any
/// URL a user pastes, which would let guild members make the server probe its own network (SSRF).
/// Sites with their own extractor (YouTube, SoundCloud, ...) are unaffected. An operator who wants
/// plain file or web page links can put `--use-extractors all` in the extra args: the last one wins.
const NO_GENERIC_EXTRACTOR: [&str; 2] = ["--use-extractors", "default,-generic"];
const VERSION_TIMEOUT: Duration = Duration::from_secs(15);
/// Most URLs one `warm` call extracts.
pub const MAX_WARM_URLS: usize = 20;
/// Room for the radio's opening tracks plus a few music quiz games' worth of prepared tracks.
const INFO_CACHE_MAX_ENTRIES: usize = 256;
/// How often background work checks whether a yt-dlp slot is free.
const BACKGROUND_POLL: Duration = Duration::from_millis(250);

/// The yt-dlp slot(s) held while a yt-dlp process runs.
struct YtDlpPermit {
    _slot: OwnedSemaphorePermit,
    _background: Option<OwnedSemaphorePermit>,
}

/// Cache key for a track URL (the resolve cache's convention).
fn url_key(url: &str) -> String {
    url.trim().to_lowercase()
}

/// The 11-character id of a YouTube video URL (`watch?v=`, `youtu.be/`, music.youtube.com,
/// `/shorts/`, `/embed/`, `/live/`); `None` for anything else.
pub fn youtube_video_id(raw: &str) -> Option<String> {
    let url = url::Url::parse(raw.trim()).ok()?;
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    let host = host.trim_start_matches("www.").trim_start_matches("m.");
    let candidate = match host {
        "youtu.be" => url.path_segments()?.next()?.to_string(),
        "youtube.com" | "music.youtube.com" => {
            let mut segs = url.path_segments()?;
            match segs.next()? {
                "watch" => url.query_pairs().find(|(k, _)| k == "v")?.1.into_owned(),
                "shorts" | "embed" | "live" => segs.next()?.to_string(),
                _ => return None,
            }
        }
        _ => return None,
    };
    (candidate.len() == 11 && candidate.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'))
        .then_some(candidate)
}

/// Turn the lines printed for a YouTube Mix into related tracks: Mix order kept, the seed video
/// itself, live streams and over-long tracks dropped, at most `limit` returned.
pub fn parse_related_output(stdout: &[u8], seed_id: &str, max_duration: Duration, limit: usize) -> Vec<SearchHit> {
    let mut hits: Vec<SearchHit> =
        parse_search_output(stdout, max_duration).into_iter().filter(|h| h.id != seed_id).collect();
    hits.truncate(limit);
    hits
}

/// Turn the lines printed by `yt-dlp --flat-playlist --print <template>` for a search into hits,
/// dropping live streams, over-long tracks and anything without an id and a URL.
pub fn parse_search_output(stdout: &[u8], max_duration: Duration) -> Vec<SearchHit> {
    stdout
        .split(|b| *b == b'\n')
        .filter(|l| !l.is_empty())
        .filter_map(|line| serde_json::from_slice::<FlatEntry>(line).ok())
        .filter_map(|e| {
            let duration = e.duration.unwrap_or(0.0).max(0.0);
            let live = matches!(e.live_status.as_deref(), Some("is_live" | "is_upcoming"));
            if live || Duration::from_secs_f64(duration) > max_duration {
                return None;
            }
            let thumbnail_url = thumbnail::pick(e.ie_key.as_deref(), e.id.as_deref(), None, &e.thumbnails);
            let id = e.id?;
            let url = e.url.filter(|u| u.starts_with("http")).unwrap_or_else(|| format!("https://www.youtube.com/watch?v={id}"));
            let title = e.title.filter(|t| !t.is_empty()).unwrap_or_else(|| title_from_url(&url));
            Some(SearchHit {
                id,
                title,
                url,
                duration_ms: (duration * 1000.0) as u64,
                channel: e.channel.or(e.uploader).unwrap_or_default(),
                thumbnail_url,
            })
        })
        .collect()
}

impl Source {
    pub fn new(
        concurrency: usize,
        limits: SharedLimits,
        extra_args: Vec<String>,
        cookies: Cookies,
        ffmpeg_path: String,
    ) -> Self {
        Self {
            permits: Arc::new(Semaphore::new(concurrency.max(1))),
            bg_permits: Arc::new(Semaphore::new(1)),
            info_cache: Arc::new(Mutex::new(HashMap::new())),
            limits,
            extra_args: Arc::new(extra_args),
            cookies,
            ffmpeg_path: Arc::new(ffmpeg_path),
            cache: Arc::new(Mutex::new(HashMap::new())),
            subtitles_cache: Arc::new(Mutex::new(HashMap::new())),
            search_cache: Arc::new(Mutex::new(HashMap::new())),
            related_cache: Arc::new(Mutex::new(HashMap::new())),
            ytdlp_version: Arc::new(Mutex::new(String::new())),
            bot_check: BotCheck::default(),
        }
    }

    /// A yt-dlp command with the configured extra arguments and, when set, `cookies`.
    fn ytdlp(&self, cookies: Option<&CookieCopy>) -> Command {
        let mut cmd = Command::new("yt-dlp");
        cmd.args(NO_GENERIC_EXTRACTOR);
        cmd.args(self.extra_args.iter());
        if let Some(c) = cookies {
            cmd.args(c.args());
        }
        cmd
    }

    /// Whether YouTube refused this address as a bot recently (see [`BOT_CHECK_COOLDOWN`]).
    pub fn blocked(&self) -> bool {
        self.bot_check.active()
    }

    #[cfg(test)]
    pub fn block_for_test(&self) {
        self.bot_check.note("ERROR: [youtube] x: Sign in to confirm you're not a bot.");
    }

    fn ensure_not_blocked(&self) -> Result<(), SourceError> {
        if self.blocked() {
            return Err(SourceError::Blocked);
        }
        Ok(())
    }

    /// The error for a failed yt-dlp run: `Blocked` (starting the cooldown) when YouTube asked
    /// for a bot check, `otherwise` else.
    fn ytdlp_failed(&self, stderr: &[u8], otherwise: SourceError) -> SourceError {
        let stderr = String::from_utf8_lossy(stderr);
        if !is_bot_check(&stderr) {
            return otherwise;
        }
        self.bot_check.note(&stderr);
        SourceError::Blocked
    }

    /// A yt-dlp slot. Background work first takes the single background slot, then waits for a
    /// free regular slot without queueing for it, so user requests that arrive later still go
    /// first (the semaphore is FIFO).
    async fn ytdlp_permit(&self, background: bool) -> Result<YtDlpPermit, SourceError> {
        if !background {
            let slot = self.permits.clone().acquire_owned().await.map_err(|_| SourceError::Failed)?;
            return Ok(YtDlpPermit { _slot: slot, _background: None });
        }
        let bg = self.bg_permits.clone().acquire_owned().await.map_err(|_| SourceError::Failed)?;
        loop {
            if let Ok(slot) = self.permits.clone().try_acquire_owned() {
                return Ok(YtDlpPermit { _slot: slot, _background: Some(bg) });
            }
            tokio::time::sleep(BACKGROUND_POLL).await;
        }
    }

    /// Keyword search (YouTube). Results are cached for 5 minutes per (query, limit).
    pub async fn search(&self, query: &str, limit: usize) -> Result<Vec<SearchHit>, SourceError> {
        let query = query.trim();
        if query.is_empty() {
            return Err(SourceError::NotFound);
        }
        let limit = if limit == 0 { DEFAULT_SEARCH_RESULTS } else { limit.min(MAX_SEARCH_RESULTS) };
        let key = format!("{limit}:{}", query.to_lowercase());
        if let Some((at, hits)) = self.search_cache.lock().unwrap().get(&key) {
            if at.elapsed() < SEARCH_CACHE_TTL {
                info!(%key, "search cache hit");
                return Ok(hits.clone());
            }
        }

        self.ensure_not_blocked()?;
        let _permit = self.permits.acquire().await.map_err(|_| SourceError::Failed)?;
        let started = Instant::now();
        // Over-fetch: live streams and over-long tracks are dropped afterwards, and for queries
        // like "lofi" most of the first results are 24/7 streams. Flat search is cheap.
        let target = format!("ytsearch{}:{query}", limit * 3 + 3);
        let cookies = self.cookies.snapshot();
        let output = timeout(
            RESOLVE_TIMEOUT,
            self.ytdlp(cookies.as_ref())
                .args(["--flat-playlist", "--no-warnings"])
                .args(["--print", "%(.{id,title,url,duration,channel,uploader,live_status,ie_key,thumbnails})j", "--", &target])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| {
            warn!("yt-dlp search timed out");
            SourceError::Failed
        })?
        .map_err(|e| {
            warn!(error = %e, "failed to run yt-dlp");
            SourceError::Failed
        })?;

        if !output.status.success() {
            warn!(stderr = %String::from_utf8_lossy(&output.stderr), "yt-dlp search failed");
            return Err(self.ytdlp_failed(&output.stderr, SourceError::Failed));
        }

        let mut hits = parse_search_output(&output.stdout, self.limits.get().max_track_duration);
        hits.truncate(limit);
        info!(elapsed_ms = started.elapsed().as_millis() as u64, results = hits.len(), "searched");

        let mut cache = self.search_cache.lock().unwrap();
        if cache.len() >= CACHE_MAX_ENTRIES {
            cache.retain(|_, (at, _)| at.elapsed() < SEARCH_CACHE_TTL);
        }
        if cache.len() < CACHE_MAX_ENTRIES {
            cache.insert(key, (Instant::now(), hits.clone()));
        }
        Ok(hits)
    }

    /// Tracks related to a YouTube video, from its Mix (`list=RD<id>`). Not a YouTube video:
    /// empty list. Results are cached for 10 minutes per (video, limit).
    pub async fn related(&self, url: &str, limit: usize) -> Result<Vec<SearchHit>, SourceError> {
        let Some(id) = youtube_video_id(url) else {
            return Ok(Vec::new());
        };
        let limit = if limit == 0 { DEFAULT_RELATED_RESULTS } else { limit.min(MAX_RELATED_RESULTS) };
        let key = format!("{limit}:{id}");
        if let Some((at, hits)) = self.related_cache.lock().unwrap().get(&key) {
            if at.elapsed() < RELATED_CACHE_TTL {
                info!(%key, "related cache hit");
                return Ok(hits.clone());
            }
        }

        self.ensure_not_blocked()?;
        let _permit = self.permits.acquire().await.map_err(|_| SourceError::Failed)?;
        let started = Instant::now();
        let mix = format!("https://www.youtube.com/watch?v={id}&list=RD{id}");
        let end = (limit + RELATED_EXTRA).to_string();
        let cookies = self.cookies.snapshot();
        let output = timeout(
            RESOLVE_TIMEOUT,
            self.ytdlp(cookies.as_ref())
                .args(["--flat-playlist", "--no-warnings", "--playlist-end", &end])
                .args(["--print", "%(.{id,title,url,duration,channel,uploader,live_status,ie_key,thumbnails})j", "--", &mix])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| {
            warn!("yt-dlp related timed out");
            SourceError::Failed
        })?
        .map_err(|e| {
            warn!(error = %e, "failed to run yt-dlp");
            SourceError::Failed
        })?;

        if !output.status.success() {
            warn!(stderr = %String::from_utf8_lossy(&output.stderr), "yt-dlp related failed");
            return Err(self.ytdlp_failed(&output.stderr, SourceError::Failed));
        }

        let hits = parse_related_output(&output.stdout, &id, self.limits.get().max_track_duration, limit);
        info!(elapsed_ms = started.elapsed().as_millis() as u64, results = hits.len(), "fetched related tracks");

        let mut cache = self.related_cache.lock().unwrap();
        if cache.len() >= CACHE_MAX_ENTRIES {
            cache.retain(|_, (at, _)| at.elapsed() < RELATED_CACHE_TTL);
        }
        if cache.len() < CACHE_MAX_ENTRIES {
            cache.insert(key, (Instant::now(), hits.clone()));
        }
        Ok(hits)
    }

    /// The cached `yt-dlp --version` (empty when unknown).
    pub fn ytdlp_version(&self) -> String {
        self.ytdlp_version.lock().unwrap().clone()
    }

    /// Run `yt-dlp --version` and cache the result; an empty string when it fails.
    pub async fn refresh_version(&self) {
        let result = timeout(
            VERSION_TIMEOUT,
            Command::new("yt-dlp").arg("--version").stdin(Stdio::null()).kill_on_drop(true).output(),
        )
        .await;
        let version = match result {
            Ok(Ok(out)) if out.status.success() => String::from_utf8_lossy(&out.stdout).trim().to_string(),
            _ => {
                warn!("could not read the yt-dlp version");
                String::new()
            }
        };
        *self.ytdlp_version.lock().unwrap() = version;
    }

    /// Resolve a URL or search keywords into a single playable track (cached for 10 minutes).
    pub async fn resolve(&self, query: &str) -> Result<Resolved, SourceError> {
        let key = query.trim().to_lowercase();
        if let Some((at, hit)) = self.cache.lock().unwrap().get(&key) {
            if at.elapsed() < CACHE_TTL {
                info!(%key, "resolve cache hit");
                return Ok(hit.clone());
            }
        }
        let resolved = self.resolve_uncached(query).await?;
        let mut cache = self.cache.lock().unwrap();
        if cache.len() >= CACHE_MAX_ENTRIES {
            cache.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        }
        if cache.len() < CACHE_MAX_ENTRIES {
            cache.insert(key, (Instant::now(), resolved.clone()));
        }
        Ok(resolved)
    }

    /// Run `yt-dlp -j` for `target` and return the first JSON line it prints.
    async fn info_line(&self, target: &str, background: bool) -> Result<Vec<u8>, SourceError> {
        self.ensure_not_blocked()?;
        let _permit = self.ytdlp_permit(background).await?;
        let started = Instant::now();
        let cookies = self.cookies.snapshot();
        let output = timeout(
            RESOLVE_TIMEOUT,
            self.ytdlp(cookies.as_ref())
                .args(["-j", "--no-playlist", "--no-warnings", "--", target])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| {
            warn!(%target, "yt-dlp resolve timed out");
            SourceError::Failed
        })?
        .map_err(|e| {
            warn!(error = %e, "failed to run yt-dlp");
            SourceError::Failed
        })?;

        if !output.status.success() {
            warn!(%target, stderr = %String::from_utf8_lossy(&output.stderr), "yt-dlp failed");
            return Err(self.ytdlp_failed(&output.stderr, SourceError::NotFound));
        }
        info!(elapsed_ms = started.elapsed().as_millis() as u64, "extracted track info");

        // For searches yt-dlp prints one JSON object per result; we asked for one.
        output.stdout.split(|b| *b == b'\n').find(|l| !l.is_empty()).map(<[u8]>::to_vec).ok_or(SourceError::NotFound)
    }

    async fn resolve_uncached(&self, query: &str) -> Result<Resolved, SourceError> {
        let target = if query.starts_with("http://") || query.starts_with("https://") {
            query.to_string()
        } else {
            format!("ytsearch1:{query}")
        };

        let line = self.info_line(&target, false).await?;
        let info: YtDlpJson = serde_json::from_slice(&line).map_err(|e| {
            warn!(error = %e, "unparseable yt-dlp output");
            SourceError::Failed
        })?;

        if info.is_live.unwrap_or(false) {
            return Err(SourceError::Live);
        }
        let duration = info.duration.unwrap_or(0.0).max(0.0);
        if Duration::from_secs_f64(duration) > self.limits.get().max_track_duration {
            return Err(SourceError::TooLong);
        }

        let thumbnail_url =
            thumbnail::pick(info.extractor_key.as_deref(), info.id.as_deref(), info.thumbnail.as_deref(), &info.thumbnails);
        let meta = SongMeta::from_info(&info);
        let url = info.webpage_url.or(info.original_url).unwrap_or(target);
        info!(%url, "resolved track");
        Ok(Resolved {
            title: info.title.unwrap_or_else(|| url.clone()),
            url,
            duration_ms: (duration * 1000.0) as u64,
            thumbnail_url,
            info: Some(InfoJson::new(&line)),
            meta,
        })
    }

    /// Extract the info JSON of an already known track URL, so a later `open` can skip extraction.
    pub async fn fetch_info(&self, url: &str) -> Result<InfoJson, SourceError> {
        self.fetch_info_as(url, false).await
    }

    async fn fetch_info_as(&self, url: &str, background: bool) -> Result<InfoJson, SourceError> {
        let line = self.info_line(url, background).await?;
        serde_json::from_slice::<YtDlpJson>(&line).map_err(|_| SourceError::Failed)?;
        Ok(InfoJson::new(&line))
    }

    /// Synchronously return a cached fresh `InfoJson` from the `resolve` cache or the warm cache.
    pub fn cached_info(&self, url: &str) -> Option<InfoJson> {
        let key = url_key(url);
        let resolved = self
            .cache
            .lock()
            .unwrap()
            .get(&key)
            .filter(|(at, _)| at.elapsed() < CACHE_TTL)
            .and_then(|(_, r)| r.info.clone())
            .filter(InfoJson::is_fresh);
        resolved.or_else(|| self.info_cache.lock().unwrap().get(&key).filter(|i| i.is_fresh()).cloned())
    }

    /// Drop any cached `InfoJson` for `url` from both caches (e.g. after a stream opened from it
    /// failed with 403), so the next open extracts afresh from yt-dlp instead of reusing bad URLs.
    pub fn invalidate_info(&self, url: &str) {
        let key = url_key(url);
        self.info_cache.lock().unwrap().remove(&key);
        let mut cache = self.cache.lock().unwrap();
        for (k, (_, resolved)) in cache.iter_mut() {
            if *k == key || url_key(&resolved.url) == key {
                resolved.info = None;
            }
        }
    }

    /// Extract the info of each URL (single tracks) as background work and keep it in the warm
    /// cache, so starting one of them later skips extraction. URLs with fresh info are skipped;
    /// failures are only logged. At most [`MAX_WARM_URLS`] URLs are looked at.
    pub async fn warm(&self, urls: &[String]) {
        for url in urls.iter().take(MAX_WARM_URLS) {
            if self.cached_info(url).is_some() {
                continue;
            }
            match self.fetch_info_as(url, true).await {
                Ok(info) => {
                    self.keep_info(url, info);
                    info!(%url, "warmed track info");
                }
                Err(e) => warn!(%url, error = %e, "could not warm track info"),
            }
        }
    }

    /// Keep `info` in the warm cache (fresh for 4 hours), evicting stale entries, then the oldest.
    fn keep_info(&self, url: &str, info: InfoJson) {
        let mut cache = self.info_cache.lock().unwrap();
        if cache.len() >= INFO_CACHE_MAX_ENTRIES {
            cache.retain(|_, i| i.is_fresh());
        }
        if cache.len() >= INFO_CACHE_MAX_ENTRIES {
            // Still full of fresh entries: drop the oldest one.
            if let Some(oldest) = cache.iter().min_by_key(|(_, i)| i.fetched_at).map(|(k, _)| k.clone()) {
                cache.remove(&oldest);
            }
        }
        cache.insert(url_key(url), info);
    }

    /// Extract one single-track URL now (a foreground yt-dlp slot) and keep its info in the warm
    /// cache, under both the requested and the canonical URL. `None` when it cannot play.
    pub async fn prepare(&self, url: &str) -> Option<Resolved> {
        match self.resolve(url).await {
            Ok(r) => {
                if let Some(info) = r.info.clone().filter(InfoJson::is_fresh) {
                    if url_key(&r.url) != url_key(url) {
                        self.keep_info(&r.url, info.clone());
                    }
                    self.keep_info(url, info);
                }
                Some(r)
            }
            Err(e) => {
                info!(%url, error = %e, "prepared track cannot play");
                None
            }
        }
    }

    /// Find a playable source for a track known only by a search query (e.g. a Spotify track):
    /// the search hit whose duration is closest to `duration_ms`.
    pub async fn match_track(&self, query: &str, duration_ms: u64) -> Result<SearchHit, SourceError> {
        let hits = self.search(query, MATCH_RESULTS).await?;
        pick_closest(&hits, duration_ms).cloned().ok_or(SourceError::NotFound)
    }

    /// Manual subtitle tracks for a YouTube video URL (empty for non-YouTube URLs).
    /// Reuses cached `resolve` info when available; otherwise fetches `yt-dlp -j` once and caches for 10 min.
    pub async fn subtitles(&self, url: &str) -> Result<Vec<SubtitleTrack>, SourceError> {
        let Some(video_id) = youtube_video_id(url) else {
            return Ok(Vec::new());
        };
        if let Some((at, tracks)) = self.subtitles_cache.lock().unwrap().get(&video_id) {
            if at.elapsed() < CACHE_TTL {
                return Ok(tracks.clone());
            }
        }
        let cached_info = {
            let cache = self.cache.lock().unwrap();
            let key = url.trim().to_lowercase();
            cache
                .get(&key)
                .filter(|(at, _)| at.elapsed() < CACHE_TTL)
                .and_then(|(_, r)| r.info.clone())
                .or_else(|| {
                    cache.values().find_map(|(at, r)| {
                        if at.elapsed() < CACHE_TTL && youtube_video_id(&r.url).as_deref() == Some(video_id.as_str()) {
                            r.info.clone()
                        } else {
                            None
                        }
                    })
                })
        };
        let tracks = if let Some(info) = cached_info.filter(InfoJson::is_fresh) {
            info.subtitles()
        } else {
            let line = self.info_line(url, false).await?;
            extract_subtitles(&line)
        };
        let mut subs_cache = self.subtitles_cache.lock().unwrap();
        if subs_cache.len() >= CACHE_MAX_ENTRIES {
            subs_cache.retain(|_, (at, _)| at.elapsed() < CACHE_TTL);
        }
        if subs_cache.len() < CACHE_MAX_ENTRIES {
            subs_cache.insert(video_id, (Instant::now(), tracks.clone()));
        }
        Ok(tracks)
    }

    /// Run `yt-dlp -U`. YouTube changes often and old yt-dlp versions stop working, so the
    /// server keeps itself current. Only works for the standalone binary (not pip installs).
    pub async fn self_update(&self) {
        let result = timeout(
            Duration::from_secs(180),
            Command::new("yt-dlp").arg("-U").stdin(Stdio::null()).kill_on_drop(true).output(),
        )
        .await;
        self.refresh_version().await;
        let version = self.ytdlp_version();
        let last_line = |b: &[u8]| String::from_utf8_lossy(b).lines().last().unwrap_or("").trim().to_string();
        match result {
            Ok(Ok(out)) if out.status.success() => {
                info!(%version, output = %last_line(&out.stdout), "yt-dlp self-update finished")
            }
            // The reason (e.g. "Insufficient permissions to write to ...") is on stderr.
            Ok(Ok(out)) => warn!(
                %version,
                output = %last_line(&out.stdout),
                error = %last_line(&out.stderr),
                "yt-dlp self-update failed"
            ),
            Ok(Err(e)) => warn!(error = %e, "could not run yt-dlp -U"),
            Err(_) => warn!("yt-dlp -U timed out"),
        }
    }

    /// Expand a playlist URL into lightweight entries (no per-track extraction).
    /// Entries keep their own watch URL, so playing one later needs no extra lookup.
    /// `background` work waits for a free yt-dlp slot (see [`Self::ytdlp_permit`]).
    pub async fn resolve_playlist(&self, url: &str, limit: usize, background: bool) -> Result<Playlist, SourceError> {
        self.ensure_not_blocked()?;
        let _permit = self.ytdlp_permit(background).await?;
        let started = Instant::now();
        let cookies = self.cookies.snapshot();
        let output = timeout(
            RESOLVE_TIMEOUT,
            self.ytdlp(cookies.as_ref())
                .args(["--flat-playlist", "--no-warnings", "--playlist-end", &limit.to_string()])
                .args(["--print", "%(.{id,title,url,duration,live_status,playlist_title,ie_key,thumbnails})j", "--", url])
                .stdin(Stdio::null())
                .kill_on_drop(true)
                .output(),
        )
        .await
        .map_err(|_| {
            warn!(%url, "yt-dlp playlist expansion timed out");
            SourceError::Failed
        })?
        .map_err(|e| {
            warn!(error = %e, "failed to run yt-dlp");
            SourceError::Failed
        })?;

        if !output.status.success() {
            warn!(%url, stderr = %String::from_utf8_lossy(&output.stderr), "yt-dlp playlist failed");
            return Err(self.ytdlp_failed(&output.stderr, SourceError::NotFound));
        }

        let max_duration = self.limits.get().max_track_duration;
        let mut title = None;
        let mut tracks = Vec::new();
        let mut skipped = 0u32;
        for line in output.stdout.split(|b| *b == b'\n').filter(|l| !l.is_empty()) {
            let Ok(e) = serde_json::from_slice::<FlatEntry>(line) else {
                continue;
            };
            title = title.or(e.playlist_title.clone());
            let name = e.title.clone().unwrap_or_default();
            let duration = e.duration.unwrap_or(0.0).max(0.0);
            let unavailable = name == "[Private video]" || name == "[Deleted video]";
            let live = matches!(e.live_status.as_deref(), Some("is_live" | "is_upcoming"));
            let too_long = Duration::from_secs_f64(duration) > max_duration;
            let thumbnail_url = thumbnail::pick(e.ie_key.as_deref(), e.id.as_deref(), None, &e.thumbnails);
            let entry_url = e
                .url
                .filter(|u| u.starts_with("http"))
                .or_else(|| e.id.map(|id| format!("https://www.youtube.com/watch?v={id}")));
            match entry_url {
                Some(entry_url) if !unavailable && !live && !too_long => tracks.push(Resolved {
                    title: if name.is_empty() { title_from_url(&entry_url) } else { name },
                    url: entry_url,
                    duration_ms: (duration * 1000.0) as u64,
                    thumbnail_url,
                    info: None,
                    meta: SongMeta::default(),
                }),
                _ => skipped += 1,
            }
        }
        if tracks.is_empty() {
            return Err(SourceError::NotFound);
        }
        info!(
            elapsed_ms = started.elapsed().as_millis() as u64,
            tracks = tracks.len(),
            skipped,
            "resolved playlist"
        );
        Ok(Playlist { title, tracks, skipped })
    }

    /// Spawn the yt-dlp download whose stdout carries the audio. With a fresh `info` the stored
    /// extraction is fed through stdin (`--load-info-json -`), which skips the second extraction.
    fn spawn_ytdlp(&self, url: &str, info: Option<&InfoJson>) -> std::io::Result<std::process::Child> {
        let info = info.filter(|i| i.is_fresh());
        if info.is_none() && self.blocked() {
            // Without stored info yt-dlp would ask YouTube again.
            return Err(std::io::Error::other(SourceError::Blocked));
        }
        let cookies = self.cookies.snapshot();
        let mut cmd = std::process::Command::new("yt-dlp");
        cmd.args(NO_GENERIC_EXTRACTOR);
        cmd.args(self.extra_args.iter());
        if let Some(c) = &cookies {
            cmd.args(c.args());
        }
        cmd.args(["-f", STREAM_FORMAT, "--no-playlist", "-q", "-o", "-"]);
        match info {
            Some(_) => cmd.args(["--load-info-json", "-"]).stdin(Stdio::piped()),
            None => cmd.args(["--", url]).stdin(Stdio::null()),
        };
        let mut ytdlp = cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn()?;
        if let (Some(info), Some(mut stdin)) = (info, ytdlp.stdin.take()) {
            let json = info.json.clone();
            std::thread::spawn(move || {
                use std::io::Write;
                let _ = stdin.write_all(&json); // dropping `stdin` closes it
            });
        }
        // With `-q` yt-dlp only writes problems to stderr: surface them in our logs (ignoring the
        // expected broken-pipe noise when a playing track is skipped or stopped early).
        if let Some(stderr) = ytdlp.stderr.take() {
            let url = url.to_string();
            let bot_check = self.bot_check.clone();
            std::thread::spawn(move || {
                use std::io::{BufRead, BufReader};
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    let trimmed = line.trim();
                    if !trimmed.is_empty() && !is_benign_pipe_close(trimmed) {
                        warn!(%url, message = %line, "yt-dlp stderr");
                        bot_check.note(trimmed);
                    }
                }
                // stderr closes when yt-dlp exits: only then may its cookie copy go.
                drop(cookies);
            });
        }
        Ok(ytdlp)
    }

    fn open_ytdlp(&self, url: &str, offset_ms: u64, info: Option<&InfoJson>, opts: OpenOpts) -> std::io::Result<Input> {
        let mut ytdlp = self.spawn_ytdlp(url, info)?;

        // Songbird can only take audio-only streams straight from yt-dlp; when the format may
        // carry video (see [`STREAM_FORMAT`]), ffmpeg extracts the audio.
        let audio_only = info.is_some_and(|i| i.is_fresh() && i.has_audio_only());
        if audio_only && !needs_ffmpeg(offset_ms, opts) {
            return Ok(ChildContainer::from(ytdlp).into());
        }

        let stdout = ytdlp.stdout.take().expect("piped stdout");
        let ffmpeg = std::process::Command::new(self.ffmpeg_path.as_str())
            .args(ffmpeg_args(offset_ms, opts))
            .stdin(Stdio::from(stdout))
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        // yt-dlp exits on its own once ffmpeg closes the pipe; reap it to avoid a zombie.
        std::thread::spawn(move || {
            let _ = ytdlp.wait();
        });
        let mut ffmpeg = ffmpeg?;
        // With `-loglevel error` ffmpeg only writes problems to stderr: surface them in our logs.
        if let Some(stderr) = ffmpeg.stderr.take() {
            let url = url.to_string();
            std::thread::spawn(move || {
                use std::io::{BufRead, BufReader};
                for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                    if !line.trim().is_empty() {
                        warn!(%url, message = %line, "ffmpeg stderr");
                    }
                }
            });
        }
        Ok(ChildContainer::from(ffmpeg).into())
    }

    /// Start an audio stream whose stdout feeds Songbird.
    ///
    /// Always streams through `yt-dlp` (reusing fresh `info` via `--load-info-json -` to skip a
    /// second extraction) so signed stream URLs, headers and anti-bot checks stay handled by
    /// `yt-dlp` instead of failing in direct `ffmpeg` HTTP fetches. With `offset_ms > 0`, loudnorm
    /// or silence skipping, audio is re-muxed to FLAC (`48 kHz` stereo, a container symphonia can
    /// read from a pipe).
    pub fn open(&self, url: &str, offset_ms: u64, info: Option<&InfoJson>, opts: OpenOpts) -> std::io::Result<Input> {
        self.open_ytdlp(url, offset_ms, info, opts)
    }
}

/// Stderr lines yt-dlp emits when the downstream reader closes the pipe on skip/stop.
fn is_benign_pipe_close(line: &str) -> bool {
    line.contains("Broken pipe") || line.contains("Exception ignored while flushing sys.stdout:")
}

/// How [`Source::open`] processes the audio.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct OpenOpts {
    /// EBU R128 loudness normalisation.
    pub loudnorm: bool,
    /// Drop the silence at the start of the stream.
    pub skip_silence: bool,
}

/// EBU R128 normalisation, single pass.
const LOUDNORM_FILTER: &str = "loudnorm=I=-16:TP=-1.5:LRA=11";

/// Drops the silence at the start of the stream (from wherever it starts): a short dip below
/// -50 dB ends the silence, so quiet intros that are actually music are kept.
const SILENCE_FILTER: &str = "silenceremove=start_periods=1:start_duration=0.05:start_threshold=-50dB";

/// Whether audio has to go through ffmpeg: to skip to an offset, to drop leading silence, or to
/// normalise loudness.
pub fn needs_ffmpeg(offset_ms: u64, opts: OpenOpts) -> bool {
    offset_ms > 0 || opts.loudnorm || opts.skip_silence
}

/// The `-af` filter chain: silence removal first, so loudnorm does not measure the silence.
fn push_audio_filters(args: &mut Vec<String>, opts: OpenOpts) {
    let filters: Vec<&str> = [(opts.skip_silence, SILENCE_FILTER), (opts.loudnorm, LOUDNORM_FILTER)]
        .into_iter()
        .filter_map(|(on, f)| on.then_some(f))
        .collect();
    if !filters.is_empty() {
        args.extend(["-af".to_string(), filters.join(",")]);
    }
}

/// ffmpeg arguments reading yt-dlp's output from stdin and writing FLAC to stdout.
pub fn ffmpeg_args(offset_ms: u64, opts: OpenOpts) -> Vec<String> {
    let mut args: Vec<String> = ["-hide_banner", "-loglevel", "error"].map(String::from).into();
    args.extend(["-i", "pipe:0", "-vn"].map(String::from));
    if offset_ms > 0 {
        // Output seeking: `pipe:0` is non-seekable, and input `-ss` before `-i pipe:0` causes
        // FFmpeg 5.x (Debian bookworm) to emit 0 bytes or truncate WebM/Opus streams.
        args.extend(["-ss".to_string(), format!("{:.3}", offset_ms as f64 / 1000.0)]);
    }
    push_audio_filters(&mut args, opts);
    // loudnorm resamples to 192 kHz by default, which Songbird's decoder cannot handle (it
    // panicked and left the track dead). Always hand it the 48 kHz stereo it mixes in.
    args.extend(["-ar", "48000", "-ac", "2"].map(String::from));
    args.extend(["-f", "flac", "-compression_level", "0", "pipe:1"].map(String::from));
    args
}

/// Manual latency measurement, needs yt-dlp and network:
/// `cargo test latency -- --ignored --nocapture` (override the URL with `LATENCY_URL`).
#[cfg(test)]
mod latency {
    use std::io::Read;

    use super::*;

    /// Time from spawning yt-dlp until its first audio byte arrives.
    fn first_byte(source: &Source, url: &str, info: Option<&InfoJson>) -> Duration {
        let started = Instant::now();
        let mut child = source.spawn_ytdlp(url, info).expect("spawn yt-dlp");
        let mut byte = [0u8; 1];
        child.stdout.take().expect("stdout").read_exact(&mut byte).expect("first byte");
        let elapsed = started.elapsed();
        let _ = child.kill();
        let _ = child.wait();
        elapsed
    }

    #[tokio::test]
    #[ignore = "needs yt-dlp and network"]
    async fn open_with_and_without_stored_info() {
        let url = std::env::var("LATENCY_URL").unwrap_or_else(|_| "https://www.youtube.com/watch?v=jNQXAC9IVRw".into());
        let limits = crate::config::Limits {
            max_queue: 500,
            max_playlist_tracks: 100,
            max_track_duration: Duration::from_secs(3 * 3600),
        };
        let source = Source::new(4, SharedLimits::new(limits), Vec::new(), Default::default(), "ffmpeg".into());
        for round in 1..=3 {
            let t = Instant::now();
            let resolved = source.resolve_uncached(&url).await.expect("resolve");
            let resolve = t.elapsed();
            let plain = first_byte(&source, &url, None);
            let cached = first_byte(&source, &url, resolved.info.as_ref());
            println!(
                "round {round}: resolve {resolve:?} | open (re-extract) {plain:?} | open (stored info) {cached:?} | \
                 before = resolve + open = {:?}, after = resolve + open(stored) = {:?}",
                resolve + plain,
                resolve + cached
            );
        }
    }
}
