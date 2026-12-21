//! The environment a child process receives.

use std::path::Path;

use crate::secret_shape::{is_secret_name, value_looks_secret};
use crate::Profile;

/// Names an agent child keeps. Everything else must be asked for by name
/// (`extra_allow`, for example a project's declared variables).
const AGENT_ALLOW: &[&str] = &[
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "PATH",
    "LANG",
    "LANGUAGE",
    "TERM",
    "COLORTERM",
    "TZ",
    "TMPDIR",
    "PWD",
    "NODE_ENV",
];

fn agent_allows(name: &str, extra_allow: &[&str]) -> bool {
    AGENT_ALLOW.contains(&name) || name.starts_with("LC_") || extra_allow.contains(&name)
}

/// Filters `vars` for a child of `profile`.
///
/// Owner: every variable except secret-shaped names and values (deny list, as
/// child-env.ts, extended). Agent: only the allow list plus `extra_allow`, and those
/// still lose secret-shaped names and values.
pub fn filter_env<I>(profile: Profile, vars: I, extra_allow: &[&str]) -> Vec<(String, String)>
where
    I: IntoIterator<Item = (String, String)>,
{
    vars.into_iter()
        .filter(|(name, value)| {
            if is_secret_name(name) || value_looks_secret(value) {
                return false;
            }
            match profile {
                Profile::Owner => true,
                Profile::Agent => agent_allows(name, extra_allow),
            }
        })
        .collect()
}

/// Puts the owner's CLI directories first on `PATH` without duplicates, as child-env.ts
/// does: systemd often supplies only system paths.
pub fn augment_path(home: &Path, path: Option<&str>) -> String {
    let mut parts: Vec<String> = vec![
        home.join(".local/bin").to_string_lossy().into_owned(),
        home.join(".bun/bin").to_string_lossy().into_owned(),
    ];
    for part in path.unwrap_or("").split(':').filter(|p| !p.is_empty()) {
        if !parts.iter().any(|existing| existing == part) {
            parts.push(part.to_string());
        }
    }
    parts.join(":")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn vars(pairs: &[(&str, &str)]) -> Vec<(String, String)> {
        pairs
            .iter()
            .map(|(k, v)| (k.to_string(), v.to_string()))
            .collect()
    }

    fn names(env: &[(String, String)]) -> Vec<&str> {
        env.iter().map(|(k, _)| k.as_str()).collect()
    }

    #[test]
    fn owner_strips_secrets_and_keeps_the_rest() {
        let env = filter_env(
            Profile::Owner,
            vars(&[
                ("OS_SESSION_SECRET", "x"),
                ("GITHUB_PAT", "x"),
                ("DATABASE_URL", "postgres://a:b@h/db"),
                ("EDITOR", "vim"),
                ("OS_FS_READ_ROOTS", "/srv"),
                ("NODE_ENV", "production"),
            ]),
            &[],
        );
        assert_eq!(names(&env), ["EDITOR", "OS_FS_READ_ROOTS", "NODE_ENV"]);
    }

    #[test]
    fn agent_keeps_only_the_allow_list() {
        let env = filter_env(
            Profile::Agent,
            vars(&[
                ("HOME", "/home/u"),
                ("PATH", "/usr/bin"),
                ("LC_ALL", "C.UTF-8"),
                ("EDITOR", "vim"),
                ("PROJECT_MODE", "dev"),
                ("SSH_AUTH_SOCK", "/tmp/agent.sock"),
            ]),
            &["PROJECT_MODE"],
        );
        assert_eq!(names(&env), ["HOME", "PATH", "LC_ALL", "PROJECT_MODE"]);
    }

    #[test]
    fn agent_allow_list_never_passes_a_secret() {
        let env = filter_env(
            Profile::Agent,
            vars(&[("API_TOKEN", "x"), ("PATH", "https://u:p@h/")]),
            &["API_TOKEN"],
        );
        assert!(env.is_empty());
    }

    #[test]
    fn path_gets_owner_bins_first_without_duplicates() {
        let path = augment_path(
            Path::new("/home/tester"),
            Some("/usr/bin:/home/tester/.bun/bin"),
        );
        assert_eq!(
            path,
            "/home/tester/.local/bin:/home/tester/.bun/bin:/usr/bin"
        );
    }
}
