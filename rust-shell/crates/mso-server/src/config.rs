//! Runtime configuration shared by every ported route.

use std::fmt;
use std::path::{Path, PathBuf};
use std::time::Instant;

/// Why the MSO state directory could not be resolved.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ConfigError {
    /// Neither `MSO_HOME` nor `HOME` is set.
    NoHome,
    /// The resolved directory is not an absolute path.
    RelativeHome(PathBuf),
}

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::NoHome => write!(f, "set MSO_HOME or HOME to locate the MSO state directory"),
            Self::RelativeHome(path) => {
                write!(
                    f,
                    "MSO state directory must be absolute: {}",
                    path.display()
                )
            }
        }
    }
}

impl std::error::Error for ConfigError {}

/// Resolve the MSO state directory: `MSO_HOME` when set, otherwise `$HOME/.mso`.
///
/// Empty values count as unset. Relative paths are refused so a server started from an
/// unexpected working directory never reads or writes state there.
pub fn mso_home_from(mso_home: Option<&str>, home: Option<&str>) -> Result<PathBuf, ConfigError> {
    let path = match mso_home.filter(|value| !value.is_empty()) {
        Some(value) => PathBuf::from(value),
        None => {
            let home = home
                .filter(|value| !value.is_empty())
                .ok_or(ConfigError::NoHome)?;
            Path::new(home).join(".mso")
        }
    };
    if path.is_absolute() {
        Ok(path)
    } else {
        Err(ConfigError::RelativeHome(path))
    }
}

/// [`mso_home_from`] with the process environment.
pub fn mso_home() -> Result<PathBuf, ConfigError> {
    mso_home_from(
        std::env::var("MSO_HOME").ok().as_deref(),
        std::env::var("HOME").ok().as_deref(),
    )
}

/// Session state can be redirected with MSO_HOME, but Bun owner stores
/// use HOME. Do not combine a redirected session with a different home.
pub(crate) fn owner_home() -> Option<String> {
    let home = std::env::var("HOME").ok()?;
    (Path::new(&home).is_absolute() && mso_home().ok()? == Path::new(&home).join(".mso"))
        .then_some(home)
}

const PACKAGE_JSON: &str = include_str!("../../../../package.json");

/// The MSO version from the repository `package.json`, as the Bun health handler reports it.
pub fn package_version() -> String {
    serde_json::from_str::<serde_json::Value>(PACKAGE_JSON)
        .ok()
        .and_then(|value| value.get("version")?.as_str().map(str::to_owned))
        .unwrap_or_else(|| "0.0.0".to_owned())
}

/// Process facts that `app/api/health/handler.ts` reads from the environment.
#[derive(Debug, Clone)]
pub struct RuntimeInfo {
    pub build_id: String,
    pub build_sha: Option<String>,
    pub runtime_instance_id: Option<String>,
    pub version: String,
    pub demo: bool,
    pub started: Instant,
}

impl RuntimeInfo {
    /// Build from a variable lookup. Empty strings fall back like the `||` in Bun.
    pub fn from_lookup(get: impl Fn(&str) -> Option<String>) -> Self {
        let non_empty = |key: &str| get(key).filter(|value| !value.is_empty());
        Self {
            build_id: non_empty("NEXT_PUBLIC_BUILD_ID").unwrap_or_else(|| "dev".to_owned()),
            build_sha: non_empty("NEXT_PUBLIC_COMMIT_SHA"),
            runtime_instance_id: non_empty("MSO_RUNTIME_INSTANCE_ID"),
            version: package_version(),
            demo: get("NEXT_PUBLIC_OS_DEMO").as_deref() == Some("1"),
            started: Instant::now(),
        }
    }

    /// Build from the process environment.
    pub fn from_env() -> Self {
        Self::from_lookup(|key| std::env::var(key).ok())
    }
}
