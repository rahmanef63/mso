//! Shell start-up files without secret exports.
//!
//! `export FOO_TOKEN=...` in `~/.bashrc` is how most CLIs keep keys. The agent sandbox
//! replaces each start-up file with a copy where such lines become comments, so login
//! shells still read aliases, PATH and prompts.

use crate::secret_shape::{is_secret_name, value_looks_secret};

fn is_name_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// The names assigned anywhere on the line: `NAME=`, `NAME+=` and fish `set [-x] NAME`.
/// A start-up file often hides an export behind a test, a second word or a comment.
fn assigned_names(line: &str) -> impl Iterator<Item = &str> {
    let posix = line.match_indices('=').filter_map(move |(eq, _)| {
        let head = &line[..eq];
        let head = head.strip_suffix('+').unwrap_or(head);
        let len = head.bytes().rev().take_while(|b| is_name_byte(*b)).count();
        (len > 0).then(|| &head[head.len() - len..])
    });
    let mut words = line
        .split(|c: char| c.is_whitespace() || c == ';')
        .filter(|word| !word.is_empty());
    let fish = std::iter::from_fn(move || {
        words.by_ref().find(|word| *word == "set")?;
        words.by_ref().find(|word| !word.starts_with('-'))
    });
    posix.chain(fish)
}

/// What the shell still expects after a line: a closing quote or a continuation line.
#[derive(Clone, Copy, Default, PartialEq, Eq)]
struct Open {
    quote: Option<char>,
    continued: bool,
}

fn scan_quotes(line: &str, before: Open) -> Open {
    let mut quote = before.quote;
    let mut word_start = !before.continued;
    let mut chars = line.chars();
    while let Some(c) = chars.next() {
        match (quote, c) {
            (None | Some('"'), '\\') if chars.next().is_none() => {
                return Open {
                    quote,
                    continued: true,
                }
            }
            (None, '#') if word_start => break,
            (None, '"' | '\'') => quote = Some(c),
            (Some(open), _) if c == open => quote = None,
            _ => {}
        }
        word_start = quote.is_none() && (c.is_whitespace() || c == ';');
    }
    Open {
        quote,
        continued: false,
    }
}

/// Returns the sanitized file and how many lines were removed. A removed line keeps only
/// the variable name in a comment; lines that continue its value are dropped.
pub fn sanitize_rc(content: &str) -> (String, usize) {
    let mut removed = 0;
    let mut open = Open::default();
    let mut in_key = false;
    let mut out = String::with_capacity(content.len());
    for line in content.split_inclusive('\n') {
        let body = line.trim_end_matches(['\n', '\r']);
        if in_key || open != Open::default() {
            removed += 1;
            open = scan_quotes(body, open);
            in_key = in_key && !body.contains("-----END");
            continue;
        }
        let name = assigned_names(body).find(|name| is_secret_name(name));
        if name.is_none() && !value_looks_secret(body) {
            out.push_str(line);
            continue;
        }
        removed += 1;
        open = scan_quotes(body, open);
        in_key = body.contains("PRIVATE KEY-----") && !body.contains("-----END");
        let name = name
            .or_else(|| assigned_names(body).next())
            .unwrap_or("value");
        let indent = &body[..body.len() - body.trim_start().len()];
        out.push_str(indent);
        // `:` keeps an indented block valid when the removed line was its only command.
        if !indent.is_empty() {
            out.push_str(": ");
        }
        out.push_str(&format!("# [mso-sandbox] removed {name}"));
        out.push_str(&line[body.len()..]);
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

    #[test]
    fn a_secret_anywhere_on_the_line_is_removed() {
        for line in [
            "export EDITOR=vim FAKE_TOKEN=hidden-value",
            "[ -t 0 ] && export FAKE_TOKEN=hidden-value",
            "if true; then FAKE_API_KEY='hidden-value'; fi",
            "declare -rx FAKE_SECRET=hidden-value",
            "FAKE_TOKEN+=hidden-value",
            "# export FAKE_TOKEN=hidden-value",
            "alias x='FAKE_TOKEN=hidden-value cmd'",
            "set --export --global FAKE_TOKEN hidden-value",
            "set -xg FAKE_TOKEN hidden-value",
        ] {
            let (out, removed) = sanitize_rc(&format!("{line}\nalias ok=1\n"));
            assert!(!out.contains("hidden-value"), "{line}: {out}");
            assert!(out.ends_with("\nalias ok=1\n"), "{line}: {out}");
            assert_eq!(removed, 1, "{line}");
        }
    }

    #[test]
    fn values_that_continue_on_the_next_lines_are_removed() {
        let (out, removed) = sanitize_rc(
            "export K=\"-----BEGIN PRIVATE KEY-----\nhidden-body\n-----END\"\nexport FAKE_TOKEN=\\\n  hidden-tail\nalias ok=1\n",
        );
        assert!(!out.contains("hidden"), "{out}");
        assert!(out.ends_with("\nalias ok=1\n"), "{out}");
        assert_eq!(removed, 5);
    }

    #[test]
    fn a_block_keeps_a_command_so_the_shell_can_still_parse_it() {
        let (out, _) = sanitize_rc("if true; then\n  export FAKE_TOKEN=x\nfi\n");
        assert_eq!(
            out,
            "if true; then\n  : # [mso-sandbox] removed FAKE_TOKEN\nfi\n"
        );
    }
}
