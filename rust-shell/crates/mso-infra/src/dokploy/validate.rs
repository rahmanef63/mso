//! Argument checks ported from `lib/infra/dokploy.ts`. Every check runs before a request.

use super::error::DokployError;

fn all(text: &str, allowed: impl Fn(char) -> bool) -> bool {
    text.chars().all(allowed)
}

fn name_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | ' ' | '-')
}

/// `^[A-Za-z0-9_-]{8,80}$`
pub fn dokploy_id(value: &str, label: &'static str) -> Result<String, DokployError> {
    let clean = value.trim();
    let ok = (8..=80).contains(&clean.len())
        && all(clean, |c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(clean.to_owned())
    } else {
        Err(DokployError::Invalid(label))
    }
}

/// Project and application names: `^[A-Za-z0-9][A-Za-z0-9._ -]{0,63}$`
pub fn resource_name(value: &str, label: &'static str) -> Result<String, DokployError> {
    let clean = value.trim();
    let mut chars = clean.chars();
    let ok = chars.next().is_some_and(|c| c.is_ascii_alphanumeric())
        && clean.len() <= 64
        && all(clean, name_char);
    if ok {
        Ok(clean.to_owned())
    } else {
        Err(DokployError::Invalid(label))
    }
}

/// GitHub owner or repository: `^[A-Za-z0-9_.-]{1,180}$`
pub fn git_part(value: &str) -> bool {
    (1..=180).contains(&value.len())
        && all(value, |c| {
            c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | '-')
        })
}

/// Branch: `^[A-Za-z0-9._\-/#]{1,180}$`
pub fn branch(value: &str) -> bool {
    (1..=180).contains(&value.len())
        && all(value, |c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/' | '#')
        })
}

/// Build path: `^\/?[A-Za-z0-9._\-/]*$`
pub fn build_path(value: &str) -> bool {
    all(value, |c| {
        c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')
    })
}

/// Domain host: lower-case labels of 1 to 63 characters and a final label of 2 to 63 letters.
pub fn host(value: &str) -> bool {
    if value.is_empty() || value.len() > 253 {
        return false;
    }
    let labels: Vec<&str> = value.split('.').collect();
    if labels.len() < 2 {
        return false;
    }
    let (tld, rest) = labels.split_last().expect("at least two labels");
    let tld_ok = (2..=63).contains(&tld.len()) && all(tld, |c| c.is_ascii_lowercase());
    tld_ok
        && rest.iter().all(|label| {
            (1..=63).contains(&label.len())
                && all(label, |c| {
                    c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-'
                })
                && !label.starts_with('-')
                && !label.ends_with('-')
        })
}

/// Dockerfile path inside the repository: relative, no `..`.
pub fn dockerfile_path(value: &str) -> bool {
    (1..=240).contains(&value.len())
        && all(value, |c| {
            c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')
        })
        && !value.starts_with('/')
        && !value.contains("..")
}

/// Docker context path: `.` or an optional leading `/` and safe characters, no `..`.
pub fn docker_context_path(value: &str) -> bool {
    let body = value.strip_prefix('/').unwrap_or(value);
    (value == "."
        || (body.len() <= 239
            && all(body, |c| {
                c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '/')
            })))
        && !value.contains("..")
}

const PUBLIC_PREFIXES: [&str; 5] = [
    "NEXT_PUBLIC_",
    "VITE_",
    "PUBLIC_",
    "REACT_APP_",
    "EXPO_PUBLIC_",
];

/// Only public browser build variables and approved release metadata may be changed.
pub fn public_build_key(key: &str) -> bool {
    key == "BATON_BUILD_SHA"
        || PUBLIC_PREFIXES.iter().any(|prefix| {
            key.strip_prefix(prefix).is_some_and(|rest| {
                !rest.is_empty()
                    && all(rest, |c| {
                        c.is_ascii_uppercase() || c.is_ascii_digit() || c == '_'
                    })
            })
        })
}

fn quote_public_value(value: &str) -> Result<String, DokployError> {
    if value.contains('\n') || value.contains('\r') || value.encode_utf16().count() > 2048 {
        return Err(DokployError::Invalid("public environment value"));
    }
    let plain = all(value, |c| {
        c.is_ascii_alphanumeric()
            || matches!(
                c,
                '_' | '.' | '/' | ':' | '@' | '?' | '&' | '=' | '%' | '+' | ',' | '~' | '-'
            )
    });
    if plain {
        Ok(value.to_owned())
    } else {
        serde_json::to_string(value).map_err(|_| DokployError::Invalid("public environment value"))
    }
}

/// Error text for a refused key, matching the TypeScript message.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum EnvEditError {
    NotPublic,
    InvalidValue,
    Duplicate(String),
}

impl std::fmt::Display for EnvEditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NotPublic => write!(f, "only public browser build variables or approved public release metadata may be changed through this operation"),
            Self::InvalidValue => write!(f, "invalid public environment value"),
            Self::Duplicate(key) => write!(f, "Dokploy environment contains duplicate {key} entries"),
        }
    }
}

impl From<EnvEditError> for DokployError {
    fn from(error: EnvEditError) -> Self {
        match error {
            EnvEditError::NotPublic => DokployError::Invalid("public build variable name"),
            EnvEditError::InvalidValue => DokployError::Invalid("public environment value"),
            EnvEditError::Duplicate(_) => {
                DokployError::Invalid("environment (duplicate entries for this key)")
            }
        }
    }
}

fn matches_key(line: &str, key: &str) -> bool {
    let rest = line.trim_start();
    let rest = match rest.strip_prefix("export") {
        Some(after) if after.starts_with(char::is_whitespace) => after.trim_start(),
        _ => rest,
    };
    rest.strip_prefix(key)
        .is_some_and(|after| after.trim_start().starts_with('='))
}

/// Port of `upsertPublicEnvText`: set one public key in a dotenv text and report whether
/// anything changed. Neighbouring lines are left exactly as they were.
pub fn upsert_public_env_text(
    source: &str,
    key: &str,
    value: &str,
) -> Result<(String, bool), EnvEditError> {
    let clean_key = key.trim();
    if !public_build_key(clean_key) {
        return Err(EnvEditError::NotPublic);
    }
    let encoded = quote_public_value(value).map_err(|_| EnvEditError::InvalidValue)?;
    let normalized = source.replace("\r\n", "\n");
    let mut lines: Vec<String> = normalized.split('\n').map(str::to_owned).collect();
    let matches: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, line)| matches_key(line, clean_key))
        .map(|(index, _)| index)
        .collect();
    if matches.len() > 1 {
        return Err(EnvEditError::Duplicate(clean_key.to_owned()));
    }
    let replacement = format!("{clean_key}={encoded}");
    if let [index] = matches[..] {
        if lines[index] == replacement {
            return Ok((source.to_owned(), false));
        }
        lines[index] = replacement;
    } else {
        while lines.last().is_some_and(|line| line.is_empty()) {
            lines.pop();
        }
        lines.push(replacement);
        lines.push(String::new());
    }
    Ok((lines.join("\n"), true))
}

#[cfg(test)]
mod tests {
    use super::*;

    // The four cases of lib/infra/dokploy.test.ts.
    #[test]
    fn updates_one_public_key_without_disturbing_neighbours() {
        let source =
            "API_SECRET=keep-private\nNEXT_PUBLIC_CONVEX_URL=https://old.example\nOTHER=value\n";
        assert_eq!(
            upsert_public_env_text(source, "NEXT_PUBLIC_CONVEX_URL", "https://api.example.com"),
            Ok(("API_SECRET=keep-private\nNEXT_PUBLIC_CONVEX_URL=https://api.example.com\nOTHER=value\n".to_owned(), true))
        );
    }

    #[test]
    fn is_idempotent_and_appends_a_missing_key() {
        assert_eq!(
            upsert_public_env_text("A=1\n", "VITE_CONVEX_URL", "https://api.example.com"),
            Ok((
                "A=1\nVITE_CONVEX_URL=https://api.example.com\n".to_owned(),
                true
            ))
        );
        let (_, changed) = upsert_public_env_text(
            "VITE_CONVEX_URL=https://api.example.com\n",
            "VITE_CONVEX_URL",
            "https://api.example.com",
        )
        .expect("upsert");
        assert!(!changed);
    }

    #[test]
    fn allows_release_metadata_only() {
        assert_eq!(
            upsert_public_env_text(
                "BATON_BUILD_SHA=old\nAPI_SECRET=keep-private\n",
                "BATON_BUILD_SHA",
                "abc123"
            ),
            Ok((
                "BATON_BUILD_SHA=abc123\nAPI_SECRET=keep-private\n".to_owned(),
                true
            ))
        );
    }

    #[test]
    fn refuses_secret_keys_multiline_values_and_duplicates() {
        assert_eq!(
            upsert_public_env_text("", "DATABASE_URL", "postgres://example"),
            Err(EnvEditError::NotPublic)
        );
        assert_eq!(
            upsert_public_env_text("", "NEXT_PUBLIC_VALUE", "one\ntwo"),
            Err(EnvEditError::InvalidValue)
        );
        assert_eq!(
            upsert_public_env_text("VITE_X=1\nVITE_X=2\n", "VITE_X", "3"),
            Err(EnvEditError::Duplicate("VITE_X".to_owned()))
        );
        assert!(EnvEditError::NotPublic
            .to_string()
            .contains("only public browser build variables or approved public release metadata"));
    }

    #[test]
    fn quotes_values_outside_the_plain_set_like_json_stringify() {
        assert_eq!(
            upsert_public_env_text("", "VITE_TITLE", "Hello world \"x\""),
            Ok(("VITE_TITLE=\"Hello world \\\"x\\\"\"\n".to_owned(), true))
        );
        assert_eq!(
            upsert_public_env_text("export VITE_TITLE = old\n", "VITE_TITLE", "new"),
            Ok(("VITE_TITLE=new\n".to_owned(), true))
        );
    }

    #[test]
    fn id_name_and_path_checks_match_the_typescript_patterns() {
        assert!(dokploy_id("app_12345678", "application id").is_ok());
        assert!(dokploy_id("short", "application id").is_err());
        assert!(dokploy_id("bad id 123456", "application id").is_err());
        assert!(resource_name("My App 1", "application name").is_ok());
        assert!(resource_name("-app", "application name").is_err());
        assert!(host("app.example.com"));
        assert!(!host("Game.example.com"));
        assert!(!host("localhost"));
        assert!(!host("a.b-.com"));
        assert!(dockerfile_path("docker/Dockerfile"));
        assert!(!dockerfile_path("/Dockerfile"));
        assert!(!dockerfile_path("../Dockerfile"));
        assert!(docker_context_path("."));
        assert!(docker_context_path("/apps/web"));
        assert!(!docker_context_path("../x"));
        assert!(branch("feature/x#1"));
        assert!(build_path("/apps/web"));
        assert!(git_part("example-app"));
        assert!(!git_part("a/b"));
    }
}
