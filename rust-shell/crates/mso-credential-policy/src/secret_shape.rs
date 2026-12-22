//! Name and value shapes that mark a secret. Values are only tested, never logged.

/// Explicit app secrets (lib/host/child-env.ts SECRET_VARS).
const SECRET_VARS: &[&str] = &[
    "OS_SESSION_SECRET",
    "OS_LOGIN_PASSWORD",
    "OS_BROWSER_SECRET",
    "OS_AGENT_TOKEN",
    "ANTHROPIC_API_KEY",
];

/// Non-secret app config a child may keep (the FS-jail roots).
const SAFE_OS_VARS: &[&str] = &["OS_FS_READ_ROOTS", "OS_FS_WRITE_ROOTS"];

/// `_SECRET|_TOKEN|_PASSWORD|_KEY` from child-env.ts, plus the shapes the audit found
/// leaking (`*_PAT`, `*_CREDENTIALS`) and their usual relatives.
const SECRET_SUFFIXES: &[&str] = &[
    "_SECRET",
    "_TOKEN",
    "_PASSWORD",
    "_KEY",
    "_PAT",
    "_CREDENTIAL",
    "_CREDENTIALS",
    "_AUTH",
    "_COOKIE",
    "_DSN",
    "_PASSPHRASE",
];

/// Token prefixes from lib/infra/provider-public-data.ts SERVICE_TOKEN.
const TOKEN_PREFIXES: &[&str] = &[
    "github_pat_",
    "ghp_",
    "gho_",
    "ghu_",
    "ghs_",
    "ghr_",
    "vcp_",
    "sk-live-",
    "sk-proj-",
    "sk-",
    "sk_live_",
    "sk_test_",
    "rk_live_",
    "rk_test_",
];

/// True when an environment variable name is secret-shaped.
pub fn is_secret_name(name: &str) -> bool {
    if SECRET_VARS.contains(&name) {
        return true;
    }
    if name.starts_with("OS_") && !SAFE_OS_VARS.contains(&name) {
        return true;
    }
    let upper = name.to_ascii_uppercase();
    SECRET_SUFFIXES.iter().any(|suffix| upper.ends_with(suffix))
}

/// True when a value carries credential material whatever its name: a URL with
/// `user:password@`, a known service token, a JWT or a PEM private key.
pub fn value_looks_secret(value: &str) -> bool {
    url_has_password(value)
        || has_token_prefix(value)
        || looks_like_jwt(value)
        || value.contains("PRIVATE KEY-----")
}

fn url_has_password(value: &str) -> bool {
    let mut rest = value;
    while let Some(index) = rest.find("://") {
        let after = &rest[index + 3..];
        let authority_end = after
            .find(|c: char| c == '/' || c == '?' || c == '#' || c.is_whitespace())
            .unwrap_or(after.len());
        let authority = &after[..authority_end];
        if let Some(at) = authority.rfind('@') {
            let userinfo = &authority[..at];
            if let Some(colon) = userinfo.find(':') {
                // The user may be empty: `redis://:password@host`.
                if colon + 1 < userinfo.len() {
                    return true;
                }
            }
        }
        rest = after;
    }
    false
}

fn is_token_char(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn word_starts(value: &str) -> impl Iterator<Item = usize> + '_ {
    value.char_indices().filter_map(move |(index, _)| {
        let prev = value[..index].chars().next_back();
        match prev {
            Some(c) if c.is_ascii_alphanumeric() || c == '_' => None,
            _ => Some(index),
        }
    })
}

fn has_token_prefix(value: &str) -> bool {
    word_starts(value).any(|start| {
        let tail = &value[start..];
        TOKEN_PREFIXES.iter().any(|prefix| {
            tail.strip_prefix(prefix)
                .map(|body| body.chars().take_while(|c| is_token_char(*c)).count() >= 16)
                .unwrap_or(false)
        })
    })
}

fn looks_like_jwt(value: &str) -> bool {
    word_starts(value).any(|start| {
        let tail = &value[start..];
        let token: String = tail
            .chars()
            .take_while(|c| is_token_char(*c) || *c == '.')
            .collect();
        let parts: Vec<&str> = token.split('.').collect();
        parts.len() >= 3
            && parts[0].starts_with("eyJ")
            && parts[0].len() >= 11
            && parts[1].starts_with("eyJ")
            && parts[1].len() >= 11
            && !parts[2].is_empty()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_from_child_env_ts_are_secret() {
        for name in [
            "OS_SESSION_SECRET",
            "OS_LOGIN_PASSWORD",
            "OS_BROWSER_SECRET",
            "OS_AGENT_TOKEN",
            "ANTHROPIC_API_KEY",
            "OS_UNSPLASH_ACCESS_KEY",
            "MODELS_LIVE_OPENAI_KEY",
            "SOME_TOKEN",
            "DB_PASSWORD",
            "APP_SECRET",
            "OS_FUTURE_THING",
        ] {
            assert!(is_secret_name(name), "{name}");
        }
    }

    #[test]
    fn audit_shapes_are_secret() {
        for name in [
            "GITHUB_PAT",
            "GOOGLE_APPLICATION_CREDENTIALS",
            "SENTRY_DSN",
            "npm_auth",
            "Session_Cookie",
        ] {
            assert!(is_secret_name(name), "{name}");
        }
    }

    #[test]
    fn ordinary_names_pass() {
        for name in [
            "PATH",
            "HOME",
            "NODE_ENV",
            "OS_FS_READ_ROOTS",
            "OS_FS_WRITE_ROOTS",
            "KEYBOARD",
            "TOKENIZERS_PARALLELISM",
        ] {
            assert!(!is_secret_name(name), "{name}");
        }
    }

    #[test]
    fn values_with_credentials_are_caught() {
        assert!(value_looks_secret(
            "postgres://app:hunter2@db.internal:5432/app"
        ));
        assert!(value_looks_secret("redis://:hunter2@cache.internal:6379/0"));
        assert!(value_looks_secret("see https://u:p@example.com/x"));
        assert!(value_looks_secret("ghp_0123456789abcdefABCDEF"));
        assert!(value_looks_secret("token=github_pat_0123456789abcdef0123"));
        assert!(value_looks_secret(
            "eyJhbGciOiJIUzI1.eyJzdWIiOiIxMjM0.c2lnbmF0dXJl"
        ));
        assert!(value_looks_secret("-----BEGIN OPENSSH PRIVATE KEY-----"));
    }

    #[test]
    fn ordinary_values_pass() {
        assert!(!value_looks_secret("/usr/local/bin:/usr/bin"));
        assert!(!value_looks_secret("https://example.com/path?q=1"));
        assert!(!value_looks_secret("ssh://git@github.com/org/repo.git"));
        assert!(!value_looks_secret("mask-task-manager"));
        assert!(!value_looks_secret("ghp_short"));
    }
}
