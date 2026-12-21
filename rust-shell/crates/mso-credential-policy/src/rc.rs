//! Shell start-up files without secret exports.
//!
//! `export FOO_TOKEN=...` in `~/.bashrc` is how most CLIs keep keys. The agent sandbox
//! replaces each start-up file with a copy where such lines become comments, so login
//! shells still read aliases, PATH and prompts.

use crate::secret_shape::{is_secret_name, value_looks_secret};

fn split_assignment(line: &str) -> Option<(&str, &str)> {
    let mut rest = line.trim_start();
    for prefix in ["export ", "declare -x ", "declare -gx ", "typeset -x "] {
        if let Some(stripped) = rest.strip_prefix(prefix) {
            rest = stripped.trim_start();
            break;
        }
    }
    // fish: set -gx NAME value / set -x NAME value
    for prefix in ["set -gx ", "set -Ux ", "set -x ", "set -g ", "set -U "] {
        if let Some(stripped) = rest.strip_prefix(prefix) {
            let stripped = stripped.trim_start();
            let end = stripped.find(char::is_whitespace).unwrap_or(stripped.len());
            return Some((&stripped[..end], stripped[end..].trim_start()));
        }
    }
    let eq = rest.find('=')?;
    let name = &rest[..eq];
    if name.is_empty() || !name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
        return None;
    }
    Some((name, &rest[eq + 1..]))
}

/// Returns the sanitized file and how many lines were removed. Removed lines keep only
/// the variable name in a comment; values are dropped.
pub fn sanitize_rc(content: &str) -> (String, usize) {
    let mut removed = 0;
    let mut out = String::with_capacity(content.len());
    for line in content.split_inclusive('\n') {
        let body = line.trim_end_matches(['\n', '\r']);
        let secret = match split_assignment(body) {
            Some((name, value)) => is_secret_name(name) || value_looks_secret(value),
            None => value_looks_secret(body),
        };
        if secret {
            removed += 1;
            let name = split_assignment(body).map(|(n, _)| n).unwrap_or("value");
            out.push_str(&format!("# [mso-sandbox] removed {name}"));
            out.push_str(&line[body.len()..]);
        } else {
            out.push_str(line);
        }
    }
    (out, removed)
}

#[cfg(test)]
mod tests {
    use super::sanitize_rc;

    #[test]
    fn secret_exports_become_comments() {
        let input = "alias ll='ls -l'\nexport CLOUDFLARE_API_TOKEN=abc\nexport PATH=\"$HOME/bin:$PATH\"\nGITHUB_PAT=xyz\n";
        let (out, removed) = sanitize_rc(input);
        assert_eq!(removed, 2);
        assert_eq!(
            out,
            "alias ll='ls -l'\n# [mso-sandbox] removed CLOUDFLARE_API_TOKEN\nexport PATH=\"$HOME/bin:$PATH\"\n# [mso-sandbox] removed GITHUB_PAT\n"
        );
        assert!(!out.contains("abc") && !out.contains("xyz"));
    }

    #[test]
    fn secret_values_under_plain_names_are_removed() {
        let (out, removed) = sanitize_rc("export DB=postgres://app:pw@db/app\n");
        assert_eq!(removed, 1);
        assert!(!out.contains("pw@"));
    }

    #[test]
    fn fish_exports_are_handled() {
        let (out, removed) =
            sanitize_rc("set -gx OPENAI_API_KEY sk-0123456789abcdefghij\nset -gx EDITOR vim\n");
        assert_eq!(removed, 1);
        assert!(out.ends_with("set -gx EDITOR vim\n"));
    }

    #[test]
    fn ordinary_file_is_unchanged() {
        let input =
            "if [ -f ~/.bash_aliases ]; then . ~/.bash_aliases; fi\nPS1='\\u@\\h:\\w\\$ '\n";
        assert_eq!(sanitize_rc(input), (input.to_string(), 0));
    }
}
