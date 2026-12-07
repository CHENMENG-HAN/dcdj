//! Optional YouTube login cookies for yt-dlp (`MUSIC_YTDLP_COOKIES`).
//!
//! The configured file (usually mounted read-only) is copied to a private temporary file for
//! every yt-dlp run: yt-dlp writes its cookie jar back on exit, and concurrent runs must not
//! share one file. The copy is deleted when the run is over and nothing is written back, so a
//! replaced file takes effect on the next run. Cookie values are never logged.
use std::{
    fs,
    path::{Path, PathBuf},
    time::{SystemTime, UNIX_EPOCH},
};

use tracing::{info, warn};

/// Cookies that show the file holds a signed-in YouTube session.
const LOGIN_COOKIES: [&str; 5] = ["SAPISID", "__Secure-3PAPISID", "__Secure-3PSID", "__Secure-1PSID", "SID"];

/// What a `cookies.txt` holds, without any values.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct Summary {
    /// Cookies for youtube.com / google.com.
    pub count: usize,
    pub has_login: bool,
    /// Earliest expiry (Unix seconds) among the login cookies; `None` for session-only ones.
    pub login_expires_at: Option<u64>,
}

/// Look at a Netscape `cookies.txt`: domain, include-subdomains, path, secure, expiry, name, value.
pub fn summarize(text: &str) -> Summary {
    let mut s = Summary::default();
    for line in text.lines() {
        let line = line.strip_prefix("#HttpOnly_").unwrap_or(line);
        if line.starts_with('#') || line.trim().is_empty() {
            continue;
        }
        let fields: Vec<&str> = line.split('\t').collect();
        let [domain, _, _, _, expiry, name, _] = fields[..] else {
            continue;
        };
        let domain = domain.trim_start_matches('.').to_ascii_lowercase();
        let ours = ["youtube.com", "google.com"].iter().any(|d| domain == *d || domain.ends_with(&format!(".{d}")));
        if !ours {
            continue;
        }
        s.count += 1;
        if LOGIN_COOKIES.contains(&name) {
            s.has_login = true;
            if let Ok(at) = expiry.trim().parse::<u64>() {
                if at > 0 {
                    s.login_expires_at = Some(s.login_expires_at.map_or(at, |e| e.min(at)));
                }
            }
        }
    }
    s
}

/// The configured cookie file, if any.
#[derive(Clone, Debug, Default)]
pub struct Cookies {
    path: Option<PathBuf>,
}

impl Cookies {
    /// Logs once what the file holds, so a missing or wrong file shows up at startup.
    pub fn new(path: Option<PathBuf>) -> Self {
        if let Some(p) = &path {
            match fs::read_to_string(p) {
                Ok(text) => log_summary(p, &summarize(&text)),
                Err(e) => warn!(path = %p.display(), error = %e, "cannot read the yt-dlp cookies file: running without cookies"),
            }
        }
        Self { path }
    }

    /// A private copy for one yt-dlp run; `None` when no file is configured or it cannot be read
    /// (that run goes without cookies).
    pub fn snapshot(&self) -> Option<CookieCopy> {
        let src = self.path.as_ref()?;
        match CookieCopy::create(src) {
            Ok(copy) => Some(copy),
            Err(e) => {
                warn!(path = %src.display(), error = %e, "cannot read the yt-dlp cookies file: running without cookies");
                None
            }
        }
    }
}

const COPY_PREFIX: &str = "dcdj-cookies-";

/// Copies outlive the process only when it is killed; they hold a login, so the next start
/// removes them (call once at startup, before any yt-dlp run).
pub fn remove_stale_copies(dir: &Path) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        if entry.file_name().to_string_lossy().starts_with(COPY_PREFIX) {
            let _ = fs::remove_file(entry.path());
        }
    }
}

fn log_summary(path: &Path, s: &Summary) {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let days_left = s.login_expires_at.map(|at| (at as i64 - now as i64) / 86_400);
    if !s.has_login {
        warn!(path = %path.display(), cookies = s.count, "the yt-dlp cookies file has no YouTube login cookies");
    } else if days_left.is_some_and(|d| d < 0) {
        warn!(path = %path.display(), cookies = s.count, ?days_left, "the YouTube login cookies have expired");
    } else {
        info!(path = %path.display(), cookies = s.count, ?days_left, "using YouTube cookies for yt-dlp");
    }
}

/// A temporary copy of the cookie file, deleted on drop.
#[derive(Debug)]
pub struct CookieCopy {
    path: PathBuf,
}

impl CookieCopy {
    fn create(src: &Path) -> std::io::Result<Self> {
        let content = fs::read(src)?;
        let path = std::env::temp_dir().join(format!("{COPY_PREFIX}{}.txt", uuid::Uuid::new_v4()));
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut opts, 0o600);
        let copy = Self { path }; // from here on, drop removes the file
        std::io::Write::write_all(&mut opts.open(&copy.path)?, &content)?;
        Ok(copy)
    }

    /// The yt-dlp arguments that use this copy.
    pub fn args(&self) -> [&std::ffi::OsStr; 2] {
        ["--cookies".as_ref(), self.path.as_os_str()]
    }
}

impl Drop for CookieCopy {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const FILE: &str = "# Netscape HTTP Cookie File\n\
        .youtube.com\tTRUE\t/\tTRUE\t1900000000\tSAPISID\tsecret\n\
        #HttpOnly_.youtube.com\tTRUE\t/\tTRUE\t1800000000\t__Secure-3PSID\tsecret\n\
        .youtube.com\tTRUE\t/\tFALSE\t0\tPREF\tx\n\
        accounts.google.com\tFALSE\t/\tTRUE\t1950000000\tLSID\tsecret\n\
        .example.com\tTRUE\t/\tFALSE\t1700000000\tSID\tother\n\
        broken line\n";

    #[test]
    fn summarizes_youtube_and_google_cookies_only() {
        let s = summarize(FILE);
        assert_eq!(s, Summary { count: 4, has_login: true, login_expires_at: Some(1_800_000_000) });
    }

    #[test]
    fn a_file_without_login_cookies_is_reported_as_such() {
        let s = summarize(".youtube.com\tTRUE\t/\tFALSE\t0\tPREF\tx\n");
        assert_eq!(s, Summary { count: 1, has_login: false, login_expires_at: None });
        assert_eq!(summarize("not a cookie file"), Summary::default());
    }

    #[test]
    fn leftover_copies_are_removed() {
        let dir = std::env::temp_dir().join(format!("dcdj-test-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&dir).unwrap();
        fs::write(dir.join(format!("{COPY_PREFIX}old.txt")), "secret").unwrap();
        fs::write(dir.join("other.txt"), "keep").unwrap();
        remove_stale_copies(&dir);
        let left: Vec<_> = fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name()).collect();
        assert_eq!(left, ["other.txt"]);
        fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn no_configured_file_means_no_cookies() {
        assert!(Cookies::new(None).snapshot().is_none());
    }

    #[test]
    fn an_unreadable_file_means_no_cookies() {
        let missing = std::env::temp_dir().join(format!("dcdj-missing-{}.txt", uuid::Uuid::new_v4()));
        assert!(Cookies::new(Some(missing)).snapshot().is_none());
    }

    #[test]
    fn each_snapshot_is_a_private_copy_removed_on_drop() {
        let src = std::env::temp_dir().join(format!("dcdj-src-{}.txt", uuid::Uuid::new_v4()));
        fs::write(&src, FILE).unwrap();
        let cookies = Cookies::new(Some(src.clone()));

        let (a, b) = (cookies.snapshot().unwrap(), cookies.snapshot().unwrap());
        let [flag, path] = a.args();
        assert_eq!(flag, "--cookies");
        let path = PathBuf::from(path);
        assert_ne!(path, PathBuf::from(b.args()[1]));
        assert_eq!(fs::read_to_string(&path).unwrap(), FILE);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }

        // A replaced file is used by the next run.
        fs::write(&src, "new").unwrap();
        assert_eq!(fs::read_to_string(PathBuf::from(cookies.snapshot().unwrap().args()[1])).unwrap(), "new");

        drop(a);
        assert!(!path.exists());
        drop(b);
        fs::remove_file(&src).unwrap();
    }
}
