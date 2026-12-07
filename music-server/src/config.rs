//! Runtime configuration.
//!
//! Precedence (lowest to highest): built-in defaults < `config.toml` < environment variables.
//! The auth token is a secret and is only ever read from the environment, or from the file named by
//! `MUSIC_AUTH_TOKEN_FILE`, which is created with a random token on first start (Docker Compose
//! shares it with the bot, so a deployer never has to make one up).
use std::{
    env, fs,
    io::Write,
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::{Arc, RwLock},
    time::Duration,
};

use serde::Deserialize;

const DEFAULT_YTDLP_EXTRA_ARGS: &str = "--extractor-args youtube:player_client=default,-tv_samsung";

#[derive(Clone, Debug)]
pub struct Config {
    pub listen_addr: SocketAddr,
    pub auth_token: String,
    pub max_queue: usize,
    /// Most entries taken from one playlist URL.
    pub max_playlist_tracks: usize,
    pub max_track_duration: Duration,
    pub ytdlp_concurrency: usize,
    /// Extra yt-dlp arguments, whitespace-separated. The default skips the `tv_samsung`
    /// client, whose responses make yt-dlp sleep ~6s before every download.
    pub ytdlp_extra_args: Vec<String>,
    /// Netscape `cookies.txt` with a YouTube login, passed to every yt-dlp run; `None` runs without.
    pub ytdlp_cookies: Option<PathBuf>,
    /// ffmpeg binary, only needed for /seek.
    pub ffmpeg_path: String,
    /// How often to run `yt-dlp -U` (YouTube breaks old versions); `None` disables it.
    pub ytdlp_update_interval: Option<Duration>,
}

/// Limits that can be changed at runtime (`SetLimits`); everything reads them at the point of use.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Limits {
    pub max_queue: usize,
    /// Most entries taken from one playlist URL.
    pub max_playlist_tracks: usize,
    pub max_track_duration: Duration,
}

impl Limits {
    pub const QUEUE_RANGE: std::ops::RangeInclusive<usize> = 1..=5000;
    pub const PLAYLIST_RANGE: std::ops::RangeInclusive<usize> = 1..=1000;
    pub const DURATION_MS_RANGE: std::ops::RangeInclusive<u64> = 60_000..=86_400_000;

    /// Check the ranges documented in the proto.
    pub fn validate(&self) -> Result<(), &'static str> {
        if !Self::QUEUE_RANGE.contains(&self.max_queue) {
            return Err("max_queue must be between 1 and 5000");
        }
        if !Self::PLAYLIST_RANGE.contains(&self.max_playlist_tracks) {
            return Err("max_playlist_tracks must be between 1 and 1000");
        }
        let ms = u64::try_from(self.max_track_duration.as_millis()).unwrap_or(u64::MAX);
        if !Self::DURATION_MS_RANGE.contains(&ms) {
            return Err("max_track_duration_ms must be between 60000 and 86400000");
        }
        Ok(())
    }
}

/// Shared, replaceable [`Limits`].
#[derive(Clone, Debug)]
pub struct SharedLimits(Arc<RwLock<Limits>>);

impl SharedLimits {
    pub fn new(limits: Limits) -> Self {
        Self(Arc::new(RwLock::new(limits)))
    }

    pub fn get(&self) -> Limits {
        *self.0.read().unwrap()
    }

    pub fn set(&self, limits: Limits) {
        *self.0.write().unwrap() = limits;
    }
}

/// Shape of `config.toml`. Every key is optional; unknown keys are rejected so typos surface.
#[derive(Deserialize, Default)]
#[serde(deny_unknown_fields)]
struct FileConfig {
    listen_addr: Option<String>,
    max_queue: Option<usize>,
    max_playlist_tracks: Option<usize>,
    max_track_secs: Option<u64>,
    ytdlp_concurrency: Option<usize>,
    ytdlp_extra_args: Option<String>,
    ytdlp_cookies: Option<String>,
    ffmpeg_path: Option<String>,
    ytdlp_update_hours: Option<u64>,
}

impl Config {
    /// The configured limits, the starting point of the runtime ones.
    pub fn limits(&self) -> Limits {
        Limits {
            max_queue: self.max_queue,
            max_playlist_tracks: self.max_playlist_tracks,
            max_track_duration: self.max_track_duration,
        }
    }

    /// Load from the process environment and the optional config file
    /// (`MUSIC_CONFIG`, or `config.toml` in the working directory when present).
    pub fn load() -> Result<Self, String> {
        let path = env::var("MUSIC_CONFIG").ok();
        let file = match &path {
            Some(p) => Some(fs::read_to_string(p).map_err(|e| format!("cannot read {p}: {e}"))?),
            None => fs::read_to_string("config.toml").ok(),
        };
        Self::from_sources(&|k| env::var(k).ok(), file.as_deref())
    }

    pub fn from_sources(env: &dyn Fn(&str) -> Option<String>, file: Option<&str>) -> Result<Self, String> {
        let f: FileConfig = match file {
            Some(text) => toml::from_str(text).map_err(|e| format!("invalid config file: {e}"))?,
            None => FileConfig::default(),
        };

        let auth_token = match (env("MUSIC_AUTH_TOKEN").filter(|t| !t.is_empty()), env("MUSIC_AUTH_TOKEN_FILE")) {
            (Some(token), _) => token,
            (None, Some(file)) if !file.trim().is_empty() => read_or_create_token(Path::new(file.trim()))?,
            _ => return Err("MUSIC_AUTH_TOKEN must be set (environment only, never in the config file)".into()),
        };

        // env > file > default
        fn pick<T: std::str::FromStr>(
            env: &dyn Fn(&str) -> Option<String>,
            key: &str,
            file: Option<T>,
            default: T,
        ) -> Result<T, String> {
            match env(key) {
                Some(raw) => raw.parse().map_err(|_| format!("invalid value for {key}: {raw}")),
                None => Ok(file.unwrap_or(default)),
            }
        }

        let listen_addr: String =
            pick(env, "MUSIC_LISTEN_ADDR", f.listen_addr, "127.0.0.1:50051".to_string())?;
        let listen_addr = listen_addr
            .parse()
            .map_err(|_| format!("invalid listen address: {listen_addr}"))?;
        let extra_args: String =
            pick(env, "MUSIC_YTDLP_EXTRA_ARGS", f.ytdlp_extra_args, DEFAULT_YTDLP_EXTRA_ARGS.to_string())?;
        let cookies: String = pick(env, "MUSIC_YTDLP_COOKIES", f.ytdlp_cookies, String::new())?;
        let update_hours: u64 = pick(env, "MUSIC_YTDLP_UPDATE_HOURS", f.ytdlp_update_hours, 24)?;

        Ok(Self {
            listen_addr,
            auth_token,
            max_queue: pick(env, "MUSIC_MAX_QUEUE", f.max_queue, 500)?,
            max_playlist_tracks: pick(env, "MUSIC_MAX_PLAYLIST_TRACKS", f.max_playlist_tracks, 100)?,
            max_track_duration: Duration::from_secs(pick(env, "MUSIC_MAX_TRACK_SECS", f.max_track_secs, 10_800)?),
            ytdlp_concurrency: pick(env, "MUSIC_YTDLP_CONCURRENCY", f.ytdlp_concurrency, 4)?,
            ytdlp_extra_args: extra_args.split_whitespace().map(String::from).collect(),
            ytdlp_cookies: Some(cookies.trim()).filter(|c| !c.is_empty()).map(PathBuf::from),
            ffmpeg_path: pick(env, "MUSIC_FFMPEG_PATH", f.ffmpeg_path, "ffmpeg".to_string())?,
            ytdlp_update_interval: (update_hours > 0).then(|| Duration::from_secs(update_hours * 3600)),
        })
    }
}

/// The token stored in `path`, or a new random one written there when the file does not exist yet.
fn read_or_create_token(path: &Path) -> Result<String, String> {
    let shown = path.display();
    match fs::OpenOptions::new().write(true).create_new(true).open(path) {
        Ok(mut f) => {
            let token: String = rand::random::<[u8; 32]>().iter().map(|b| format!("{b:02x}")).collect();
            f.write_all(token.as_bytes()).map_err(|e| format!("cannot write {shown}: {e}"))?;
            Ok(token)
        }
        Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
            let token = fs::read_to_string(path).map_err(|e| format!("cannot read {shown}: {e}"))?;
            let token = token.trim();
            if token.is_empty() {
                return Err(format!("{shown} is empty; delete it to have a new token created"));
            }
            Ok(token.to_string())
        }
        Err(e) => Err(format!("cannot create {shown}: {e}")),
    }
}

#[cfg(test)]
mod tests {
    use std::collections::HashMap;

    use super::*;

    fn env_of(pairs: &[(&str, &str)]) -> impl Fn(&str) -> Option<String> {
        let map: HashMap<String, String> = pairs.iter().map(|(k, v)| (k.to_string(), v.to_string())).collect();
        move |k| map.get(k).cloned()
    }

    #[test]
    fn defaults_apply_when_only_the_token_is_set() {
        let c = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t")]), None).unwrap();
        assert_eq!(c.listen_addr.to_string(), "127.0.0.1:50051");
        assert_eq!((c.max_queue, c.max_playlist_tracks, c.ytdlp_concurrency), (500, 100, 4));
        assert_eq!(c.max_track_duration, Duration::from_secs(10_800));
        assert_eq!(c.ytdlp_update_interval, Some(Duration::from_secs(24 * 3600)));
        assert!(c.ytdlp_extra_args.iter().any(|a| a.contains("-tv_samsung")));
        assert_eq!(c.ytdlp_cookies, None);
    }

    #[test]
    fn cookies_path_comes_from_env_or_file_and_blank_means_none() {
        let env = env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_YTDLP_COOKIES", "/cookies/cookies.txt")]);
        let c = Config::from_sources(&env, None).unwrap();
        assert_eq!(c.ytdlp_cookies, Some(PathBuf::from("/cookies/cookies.txt")));

        let c = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t")]), Some("ytdlp_cookies = \"c.txt\"")).unwrap();
        assert_eq!(c.ytdlp_cookies, Some(PathBuf::from("c.txt")));

        let env = env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_YTDLP_COOKIES", " ")]);
        assert_eq!(Config::from_sources(&env, None).unwrap().ytdlp_cookies, None);
    }

    #[test]
    fn file_overrides_defaults_and_env_overrides_file() {
        let file = "max_queue = 50\nlisten_addr = \"0.0.0.0:6000\"\nytdlp_update_hours = 0";
        let c = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t")]), Some(file)).unwrap();
        assert_eq!(c.max_queue, 50);
        assert_eq!(c.listen_addr.to_string(), "0.0.0.0:6000");
        assert_eq!(c.ytdlp_update_interval, None);

        let env = env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_MAX_QUEUE", "7")]);
        let c = Config::from_sources(&env, Some(file)).unwrap();
        assert_eq!(c.max_queue, 7);
        assert_eq!(c.listen_addr.to_string(), "0.0.0.0:6000");
    }

    #[test]
    fn token_is_required_and_cannot_come_from_the_file() {
        assert!(Config::from_sources(&env_of(&[]), None).is_err());
        assert!(Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "")]), None).is_err());
        let err = Config::from_sources(&env_of(&[]), Some("auth_token = \"x\"")).unwrap_err();
        assert!(err.contains("invalid config file"), "{err}");
    }

    #[test]
    fn token_file_is_created_once_and_reused_but_the_env_wins() {
        let dir = env::temp_dir().join(format!("dcdj-token-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("music-auth-token");
        let path = file.to_str().unwrap();

        let first = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN_FILE", path)]), None).unwrap().auth_token;
        assert_eq!(first.len(), 64);
        assert_eq!(fs::read_to_string(&file).unwrap(), first);
        let again = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN_FILE", path)]), None).unwrap().auth_token;
        assert_eq!(again, first);

        let env = env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_AUTH_TOKEN_FILE", path)]);
        assert_eq!(Config::from_sources(&env, None).unwrap().auth_token, "t");

        fs::write(&file, " \n").unwrap();
        assert!(Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN_FILE", path)]), None).is_err());
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_unknown_keys_and_bad_values() {
        let env = env_of(&[("MUSIC_AUTH_TOKEN", "t")]);
        assert!(Config::from_sources(&env, Some("max_quue = 5")).is_err());
        assert!(Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_MAX_QUEUE", "lots")]), None).is_err());
        assert!(Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t"), ("MUSIC_LISTEN_ADDR", "nope")]), None).is_err());
    }

    #[test]
    fn limits_are_validated_against_the_documented_ranges() {
        let ok = Limits { max_queue: 500, max_playlist_tracks: 100, max_track_duration: Duration::from_secs(10_800) };
        assert!(ok.validate().is_ok());
        let edge = |q, p, ms| Limits { max_queue: q, max_playlist_tracks: p, max_track_duration: Duration::from_millis(ms) };
        assert!(edge(1, 1, 60_000).validate().is_ok());
        assert!(edge(5000, 1000, 86_400_000).validate().is_ok());
        assert!(edge(0, 100, 600_000).validate().is_err());
        assert!(edge(5001, 100, 600_000).validate().is_err());
        assert!(edge(10, 0, 600_000).validate().is_err());
        assert!(edge(10, 1001, 600_000).validate().is_err());
        assert!(edge(10, 10, 59_999).validate().is_err());
        assert!(edge(10, 10, 86_400_001).validate().is_err());
    }

    #[test]
    fn shared_limits_replace_the_value_for_every_clone() {
        let c = Config::from_sources(&env_of(&[("MUSIC_AUTH_TOKEN", "t")]), None).unwrap();
        let a = SharedLimits::new(c.limits());
        let b = a.clone();
        assert_eq!(b.get().max_queue, 500);
        a.set(Limits { max_queue: 3, ..a.get() });
        assert_eq!(b.get().max_queue, 3);
    }
}
