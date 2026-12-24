//! Where Bun's session settings live: its environment and the checkout's `.env.local`.
//!
//! Both files are read again for each request, as Bun reads the device store. A sign-out, a
//! role change or a rotated secret therefore counts from the next request on.

use std::fs::File;
use std::io::Read as _;
use std::path::{Path, PathBuf};

use crate::token::MIN_SECRET_LEN;

const MAX_ENV_BYTES: u64 = 1024 * 1024;
const SECRET: &str = "OS_SESSION_SECRET";
const STORE: &str = "OS_DEVICE_STORE";
const ORIGIN: &str = "OS_PUBLIC_ORIGIN";
const DEMO: &str = "NEXT_PUBLIC_OS_DEMO";

/// Paths and process variables. No `Debug`: the variables can hold the signing secret.
pub struct SessionSource {
    env_file: Option<PathBuf>,
    default_store: PathBuf,
    home: Option<PathBuf>,
    process: Vec<(&'static str, String)>,
}

pub(crate) struct Settings {
    pub secret: String,
    pub device_store: PathBuf,
}

impl SessionSource {
    /// `state` is the MSO state directory (`~/.mso`). A variable from `get`, the process
    /// environment, wins over the same name in `env_file`, as it does in Bun.
    pub fn new(
        state: &Path,
        env_file: Option<PathBuf>,
        get: impl Fn(&str) -> Option<String>,
    ) -> Self {
        let names = [SECRET, STORE, ORIGIN, DEMO];
        Self {
            env_file,
            default_store: state.join("auth-devices.json"),
            home: get("HOME")
                .map(PathBuf::from)
                .filter(|home| home.is_absolute()),
            process: names
                .into_iter()
                .filter_map(|name| Some((name, get(name)?)))
                .collect(),
        }
    }

    /// Why Bun answers every request, or `None` when this process can check sessions.
    pub fn unavailable(&self) -> Option<&'static str> {
        let settings = match self.load(Some("localhost")) {
            Ok(settings) => settings,
            Err(reason) => return Some(reason),
        };
        crate::devices::Store::read(&settings.device_store).err()
    }

    pub(crate) fn load(&self, host: Option<&str>) -> Result<Settings, &'static str> {
        let file = match &self.env_file {
            Some(path) => {
                read_small_file(path, MAX_ENV_BYTES).ok_or("the settings file is not readable")?
            }
            None => String::new(),
        };
        let get = |name: &str| match self.process.iter().find(|(key, _)| *key == name) {
            Some((_, value)) => Ok(Some(value.clone())),
            None => file_value(&file, name),
        };
        if get(DEMO)?.as_deref() == Some("1") {
            return Err("demo mode has no sessions");
        }
        if !is_cockpit(host, get(ORIGIN)?.as_deref()) {
            return Err("the request is for another host name");
        }
        let secret =
            get(SECRET)?.filter(|secret| secret.is_ascii() && secret.len() >= MIN_SECRET_LEN);
        let secret = secret.ok_or("no usable session secret")?;
        let device_store = match get(STORE)? {
            None => self.default_store.clone(),
            Some(raw) => match (raw.strip_prefix("~/"), &self.home) {
                (Some(rest), Some(home)) => home.join(rest),
                _ if Path::new(&raw).is_absolute() => PathBuf::from(raw),
                _ => return Err("the device store path is not absolute"),
            },
        };
        Ok(Settings {
            secret,
            device_store,
        })
    }
}

/// Bun hands other host names to the app or viewer that owns them, before any route runs.
fn is_cockpit(host: Option<&str>, public_origin: Option<&str>) -> bool {
    let Some(host) = host.map(str::to_ascii_lowercase) else {
        return false;
    };
    let bare = host.rsplit_once(':').map_or(host.as_str(), |(name, port)| {
        if !port.is_empty() && port.bytes().all(|b| b.is_ascii_digit()) {
            name
        } else {
            &host
        }
    });
    let public = public_origin.and_then(|origin| origin.strip_prefix("https://"));
    let public = public.map(|name| name.strip_suffix('/').unwrap_or(name).to_ascii_lowercase());
    matches!(bare, "localhost" | "127.0.0.1" | "[::1]") || public.is_some_and(|name| name == host)
}

/// One `NAME=value` from an env file. A value that Bun, systemd and this reader might not
/// read alike (escapes, comments, a second definition) is an error, not a guess.
fn file_value(file: &str, name: &str) -> Result<Option<String>, &'static str> {
    let mut found = None;
    for line in file.lines().map(str::trim) {
        let line = line.strip_prefix("export ").map_or(line, str::trim_start);
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        if key.trim() != name {
            continue;
        }
        let value = value.trim();
        let quoted = ['"', '\'']
            .iter()
            .find_map(|q| value.strip_prefix(*q)?.strip_suffix(*q));
        let value = quoted.unwrap_or(value);
        let plain = value
            .bytes()
            .all(|b| b.is_ascii_graphic() && !b"\"'`$\\#".contains(&b));
        if !plain || found.replace(value.to_owned()).is_some() {
            return Err("a session setting is ambiguous");
        }
    }
    Ok(found)
}

pub(crate) fn read_small_file(path: &Path, limit: u64) -> Option<String> {
    let mut text = String::new();
    let read = File::open(path)
        .ok()?
        .take(limit + 1)
        .read_to_string(&mut text)
        .ok()?;
    (read as u64 <= limit).then_some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_only_plain_settings() {
        let value = |file: &str| file_value(file, "KEY");
        assert_eq!(value("OTHER=1\n KEY=abc \n"), Ok(Some("abc".into())));
        assert_eq!(value("export KEY='abc'\r\n"), Ok(Some("abc".into())));
        assert_eq!(value("KEY=\"abc\""), Ok(Some("abc".into())));
        assert_eq!(value("KEY="), Ok(Some(String::new())));
        assert_eq!(value("#KEY=old\nXKEY=1\nKEY_2=1"), Ok(None));
        for unclear in [
            "KEY=a\nKEY=b",
            "KEY=a # b",
            "KEY=a$B",
            "KEY=\"a",
            "KEY=a\\nb",
            "KEY=é",
        ] {
            assert!(value(unclear).is_err(), "{unclear}");
        }
    }

    #[test]
    fn answers_only_for_the_cockpit_host() {
        let public = Some("https://mso.example.com");
        for host in [
            "mso.example.com",
            "MSO.example.com",
            "localhost",
            "127.0.0.1:4174",
            "[::1]:4174",
        ] {
            assert!(is_cockpit(Some(host), public), "{host}");
        }
        for host in [
            "app.example.com",
            "mso.example.com.evil.test",
            "x.localhost",
            "127.0.0.2",
            "",
        ] {
            assert!(!is_cockpit(Some(host), public), "{host}");
        }
        assert!(!is_cockpit(None, public));
        assert!(!is_cockpit(Some("mso.example.com"), None));
        assert!(!is_cockpit(
            Some("mso.example.com"),
            Some("http://mso.example.com")
        ));
    }
}
