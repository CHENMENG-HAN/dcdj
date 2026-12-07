//! Picking artwork URLs that the web console is allowed to load.
//!
//! The web page's Content-Security-Policy only permits images from a short allow-list of hosts,
//! so the server never hands out a thumbnail URL outside it. YouTube thumbnails are derived from
//! the video id (deterministic, no extra lookup); other sources use what yt-dlp reports.
use serde::Deserialize;

#[derive(Debug, Deserialize, Clone, Default)]
pub struct Thumb {
    pub url: Option<String>,
    pub width: Option<u32>,
}

/// Hosts the web console may load images from (keep in sync with the CSP in the bot's web server):
/// YouTube, SoundCloud and Spotify cover art.
pub fn is_allowed_host(host: &str) -> bool {
    host == "i.ytimg.com" || host == "i.scdn.co" || host == "sndcdn.com" || host.ends_with(".sndcdn.com")
}

pub fn is_allowed_url(raw: &str) -> bool {
    url::Url::parse(raw).ok().is_some_and(|u| u.scheme() == "https" && u.host_str().is_some_and(is_allowed_host))
}

fn looks_like_youtube_id(id: &str) -> bool {
    (6..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// `mqdefault` is 320x180: sharp enough for list rows and the now-playing card.
pub fn youtube_thumbnail(id: &str) -> Option<String> {
    looks_like_youtube_id(id).then(|| format!("https://i.ytimg.com/vi/{id}/mqdefault.jpg"))
}

/// Choose the best allowed thumbnail for an entry, or `None` (the UI then shows its gradient).
pub fn pick(extractor: Option<&str>, id: Option<&str>, thumbnail: Option<&str>, thumbnails: &[Thumb]) -> Option<String> {
    if extractor.is_some_and(|e| e.to_ascii_lowercase().starts_with("youtube")) {
        return id.and_then(youtube_thumbnail);
    }
    // Prefer the smallest image that is at least 120px wide; fall back to anything allowed.
    let mut candidates: Vec<(&str, u32)> = thumbnails
        .iter()
        .filter_map(|t| Some((t.url.as_deref()?, t.width.unwrap_or(0))))
        .chain(thumbnail.map(|u| (u, 0)))
        .filter(|(u, _)| is_allowed_url(u))
        .collect();
    candidates.sort_by_key(|(_, w)| if *w >= 120 { *w } else { u32::MAX });
    candidates.first().map(|(u, _)| (*u).to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn thumb(url: &str, width: u32) -> Thumb {
        Thumb { url: Some(url.into()), width: Some(width) }
    }

    #[test]
    fn allows_only_known_image_hosts_over_https() {
        assert!(is_allowed_url("https://i.ytimg.com/vi/abc/mqdefault.jpg"));
        assert!(is_allowed_url("https://i1.sndcdn.com/artworks-x-large.jpg"));
        assert!(is_allowed_url("https://i.scdn.co/image/ab67616d0000b273"));
        assert!(!is_allowed_url("https://scdn.co/image/x"));
        assert!(!is_allowed_url("https://mosaic.scdn.co/image/x"));
        assert!(!is_allowed_url("https://i.scdn.co.evil.example/x.jpg"));
        assert!(!is_allowed_url("http://i.ytimg.com/vi/abc/mqdefault.jpg"), "plain http");
        assert!(!is_allowed_url("https://evil.example/i.ytimg.com/x.jpg"));
        assert!(!is_allowed_url("https://i.ytimg.com.evil.example/x.jpg"));
        assert!(!is_allowed_url("https://notsndcdn.com/x.jpg"));
        assert!(!is_allowed_url("javascript:alert(1)"));
    }

    #[test]
    fn youtube_thumbnails_come_from_the_video_id() {
        assert_eq!(
            pick(Some("Youtube"), Some("test_video2"), None, &[]).as_deref(),
            Some("https://i.ytimg.com/vi/test_video2/mqdefault.jpg")
        );
        // Whatever yt-dlp reports is ignored for YouTube, so a hostile value cannot leak through.
        assert_eq!(pick(Some("Youtube"), Some("bad id/../"), Some("https://evil.example/x.jpg"), &[]), None);
        assert_eq!(pick(Some("Youtube"), None, None, &[]), None);
    }

    #[test]
    fn other_sources_use_the_smallest_adequate_allowed_image() {
        let thumbs = [
            thumb("https://i1.sndcdn.com/small-t50x50.jpg", 50),
            thumb("https://i1.sndcdn.com/mid-t300x300.jpg", 300),
            thumb("https://i1.sndcdn.com/big-t500x500.jpg", 500),
            thumb("https://evil.example/huge.jpg", 120),
        ];
        assert_eq!(pick(Some("Soundcloud"), Some("1"), None, &thumbs).as_deref(), Some("https://i1.sndcdn.com/mid-t300x300.jpg"));
    }

    #[test]
    fn falls_back_to_the_single_thumbnail_field_and_then_to_nothing() {
        assert_eq!(pick(Some("Soundcloud"), None, Some("https://i1.sndcdn.com/a.jpg"), &[]).as_deref(), Some("https://i1.sndcdn.com/a.jpg"));
        assert_eq!(pick(Some("Generic"), None, Some("https://evil.example/a.jpg"), &[]), None);
        assert_eq!(pick(None, None, None, &[]), None);
    }
}
