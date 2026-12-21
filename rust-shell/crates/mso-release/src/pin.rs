//! The release-pin block inside `scripts/install.sh`:
//!
//! ```text
//! # BEGIN release pin (...)
//! RELEASE_TAG="v0.3.0"
//! RELEASE_COMMIT="<40 hex>"
//! CORE_SHA256="<64 hex>"
//! MACOS_SHA256="<64 hex>"
//! TERMUX_SHA256="<64 hex>"
//! # END release pin
//! ```
//!
//! Pure text handling only, so it is fully unit-tested without Git.

pub const BEGIN: &str = "# BEGIN release pin";
pub const END: &str = "# END release pin";

/// Bootstrap variable → payload path (under `scripts/`) that it pins.
pub const PAYLOADS: [(&str, &str); 3] = [
    ("CORE_SHA256", "install-core.sh"),
    ("MACOS_SHA256", "install-macos.sh"),
    ("TERMUX_SHA256", "install-termux.sh"),
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Pin {
    pub tag: String,
    pub commit: String,
    /// Digests in `PAYLOADS` order.
    pub digests: Vec<String>,
}

/// Same grammar the self-update stable channel accepts, with the `v` required.
pub fn valid_tag(tag: &str) -> bool {
    let Some(rest) = tag.strip_prefix('v') else {
        return false;
    };
    let parts: Vec<&str> = rest.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|p| (1..=4).contains(&p.len()) && p.bytes().all(|b| b.is_ascii_digit()))
}

pub fn valid_hex(value: &str, len: usize) -> bool {
    value.len() == len
        && value
            .bytes()
            .all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

/// Line span `(begin, end)` of the single pin block (indices of the marker lines).
fn block_span(lines: &[&str]) -> Result<(usize, usize), String> {
    let begins: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.starts_with(BEGIN))
        .map(|(i, _)| i)
        .collect();
    let ends: Vec<usize> = lines
        .iter()
        .enumerate()
        .filter(|(_, l)| l.trim_end() == END)
        .map(|(i, _)| i)
        .collect();
    match (begins.as_slice(), ends.as_slice()) {
        ([b], [e]) if b < e => Ok((*b, *e)),
        _ => Err("scripts/install.sh must contain exactly one release-pin block".into()),
    }
}

fn assignment(line: &str) -> Option<(&str, &str)> {
    let (key, value) = line.split_once('=')?;
    let value = value.strip_prefix('"')?.strip_suffix('"')?;
    Some((key, value))
}

pub fn parse(bootstrap: &str) -> Result<Pin, String> {
    let lines: Vec<&str> = bootstrap.lines().collect();
    let (begin, end) = block_span(&lines)?;
    let mut fields: Vec<(&str, &str)> = Vec::new();
    for line in &lines[begin + 1..end] {
        let (key, value) =
            assignment(line).ok_or_else(|| format!("unexpected line in release pin: {line}"))?;
        if fields.iter().any(|(k, _)| *k == key) {
            return Err(format!("duplicate {key} in release pin"));
        }
        fields.push((key, value));
    }
    let get = |key: &str| {
        fields
            .iter()
            .find(|(k, _)| *k == key)
            .map(|(_, v)| v.to_string())
    };
    let expected = 2 + PAYLOADS.len();
    if fields.len() != expected {
        return Err(format!(
            "release pin must have exactly {expected} assignments"
        ));
    }
    let tag = get("RELEASE_TAG").ok_or("release pin is missing RELEASE_TAG")?;
    let commit = get("RELEASE_COMMIT").ok_or("release pin is missing RELEASE_COMMIT")?;
    if !valid_tag(&tag) {
        return Err(format!("RELEASE_TAG {tag:?} is not a vX.Y.Z release tag"));
    }
    if !valid_hex(&commit, 40) {
        return Err("RELEASE_COMMIT must be a full 40-character lowercase commit sha".into());
    }
    let mut digests = Vec::new();
    for (key, _) in PAYLOADS {
        let digest = get(key).ok_or_else(|| format!("release pin is missing {key}"))?;
        if !valid_hex(&digest, 64) {
            return Err(format!("{key} must be a 64-character lowercase SHA-256"));
        }
        digests.push(digest);
    }
    Ok(Pin {
        tag,
        commit,
        digests,
    })
}

fn render_fields(pin: &Pin) -> Vec<String> {
    let mut out = vec![
        format!("RELEASE_TAG=\"{}\"", pin.tag),
        format!("RELEASE_COMMIT=\"{}\"", pin.commit),
    ];
    for ((key, _), digest) in PAYLOADS.iter().zip(&pin.digests) {
        out.push(format!("{key}=\"{digest}\""));
    }
    out
}

/// Rewrites only the assignments inside the block; marker lines and the rest stay byte-identical.
pub fn replace_block(bootstrap: &str, pin: &Pin) -> Result<String, String> {
    let lines: Vec<&str> = bootstrap.lines().collect();
    let (begin, end) = block_span(&lines)?;
    let mut out: Vec<String> = lines[..=begin].iter().map(|l| l.to_string()).collect();
    out.extend(render_fields(pin));
    out.extend(lines[end..].iter().map(|l| l.to_string()));
    let mut text = out.join("\n");
    if bootstrap.ends_with('\n') {
        text.push('\n');
    }
    Ok(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(tag: &str) -> Pin {
        Pin {
            tag: tag.into(),
            commit: "a".repeat(40),
            digests: vec!["b".repeat(64), "c".repeat(64), "d".repeat(64)],
        }
    }

    fn bootstrap_with(pin: &Pin) -> String {
        let body = render_fields(pin).join("\n");
        format!(
            "#!/usr/bin/env bash\nset -e\n{BEGIN} (tool)\n{body}\n{END}\nRAW=\"$RELEASE_COMMIT\"\n"
        )
    }

    #[test]
    fn round_trips_and_only_touches_the_block() {
        let old = bootstrap_with(&sample("v0.3.0"));
        assert_eq!(parse(&old).unwrap(), sample("v0.3.0"));
        let new = replace_block(&old, &sample("v0.3.1")).unwrap();
        assert_eq!(parse(&new).unwrap(), sample("v0.3.1"));
        assert_eq!(old.replace("v0.3.0", "v0.3.1"), new);
    }

    #[test]
    fn rejects_malformed_pins() {
        let good = bootstrap_with(&sample("v0.3.0"));
        assert!(parse(&good.replace("v0.3.0", "main")).is_err());
        assert!(parse(&good.replace(&"a".repeat(40), &"a".repeat(39))).is_err());
        assert!(parse(&good.replace(&"b".repeat(64), &"B".repeat(64))).is_err());
        assert!(parse(&good.replace(END, "# nope")).is_err());
        assert!(parse(&format!("{good}{BEGIN}\n{END}\n")).is_err());
        assert!(parse(&good.replace("MACOS_SHA256", "OTHER_SHA256")).is_err());
    }

    #[test]
    fn tag_grammar_matches_the_stable_channel() {
        for ok in ["v0.3.0", "v10.0.1", "v1234.1.1"] {
            assert!(valid_tag(ok), "{ok}");
        }
        for bad in [
            "0.3.0",
            "v0.3",
            "v0.3.0-rc1",
            "v12345.0.0",
            "vx.y.z",
            "v0..1",
        ] {
            assert!(!valid_tag(bad), "{bad}");
        }
    }
}
