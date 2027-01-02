//! Mirror the validated projection in lib/auth/account-profile.ts, never echo a raw file.
use super::super::reads::js_space;
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Serialize;
use serde_json::Value;

#[derive(Serialize)]
pub(super) struct Profile {
    name: String,
    icon: Icon,
}

#[derive(Serialize)]
#[serde(tag = "type", rename_all = "lowercase")]
enum Icon {
    Preset { id: String },
    Library { value: String },
    Image { src: String },
}

fn name(s: &str) -> Option<String> {
    if s.chars().any(|c| c < ' ' || c == '\u{7f}') {
        return None;
    }
    let clean = s
        .trim_matches(js_space)
        .split(' ')
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" ");
    (1..=40)
        .contains(&clean.encode_utf16().count())
        .then_some(clean)
}

fn library(s: &str) -> bool {
    if s.encode_utf16().count() > 96 {
        return false;
    }
    let id = s
        .rsplit_once("?c=")
        .filter(|(_, color)| color.len() == 6 && color.bytes().all(|c| c.is_ascii_hexdigit()))
        .map_or(s, |(id, _)| id);
    match id.split_once(':') {
        Some(("emoji", glyph)) => {
            (1..=8).contains(&glyph.encode_utf16().count()) && !glyph.contains(js_space)
        }
        Some(("phosphor" | "lucide", key)) => {
            !key.is_empty() && key.bytes().all(|c| c.is_ascii_alphanumeric())
        }
        _ => false,
    }
}

// Buffer.toString("ascii") masks bit 7.
fn ascii(bytes: &[u8], expected: &[u8]) -> bool {
    bytes.iter().map(|b| b & 127).eq(expected.iter().copied())
}

fn image(s: &str) -> Option<String> {
    if s.len() > 48000 {
        return None;
    }
    let (kind, data) = s.strip_prefix("data:image/")?.split_once(";base64,")?;
    let raw = data.trim_end_matches('=');
    if data.len() - raw.len() > 2
        || !raw
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'+' || b == b'/')
    {
        return None;
    }
    // Node tolerates partial final groups and ignores non-significant trailing bits.
    let config = base64::engine::general_purpose::GeneralPurposeConfig::new()
        .with_decode_allow_trailing_bits(true)
        .with_decode_padding_mode(base64::engine::DecodePaddingMode::Indifferent);
    let codec =
        base64::engine::general_purpose::GeneralPurpose::new(&base64::alphabet::STANDARD, config);
    let raw = if raw.len() % 4 == 1 {
        &raw[..raw.len() - 1]
    } else {
        raw
    };
    let bytes = codec.decode(raw).ok()?;
    if !(16..=32000).contains(&bytes.len()) {
        return None;
    }
    let valid = match kind {
        "png" => bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        "jpeg" => bytes.starts_with(&[255, 216, 255]),
        "gif" => ascii(&bytes[..6], b"GIF87a") || ascii(&bytes[..6], b"GIF89a"),
        "webp" => ascii(&bytes[..4], b"RIFF") && ascii(&bytes[8..12], b"WEBP"),
        _ => false,
    };
    valid.then(|| format!("data:image/{kind};base64,{}", STANDARD.encode(bytes)))
}

pub(super) fn parse(v: &Value) -> Option<Profile> {
    let name = name(v["name"].as_str()?)?;
    let icon = &v["icon"];
    let icon = match icon["type"].as_str()? {
        "preset" => {
            let id = icon["id"].as_str()?;
            if !matches!(
                id,
                "user" | "spark" | "shield" | "star" | "heart" | "zap" | "leaf" | "compass"
            ) {
                return None;
            }
            Icon::Preset { id: id.into() }
        }
        "library" => {
            let value = icon["value"].as_str()?;
            if !library(value) {
                return None;
            }
            Icon::Library {
                value: value.into(),
            }
        }
        "image" => Icon::Image {
            src: image(icon["src"].as_str()?)?,
        },
        _ => return None,
    };
    Some(Profile { name, icon })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limits_and_whitespace() {
        assert_eq!(name("\u{feff}  A  B  ").as_deref(), Some("A B"));
        assert_eq!(name("a\nb"), None);
        assert!(library("emoji:🌿🌿🌿🌿?c=ABCdef"));
        assert!(!library("emoji:🌿🌿🌿🌿🌿"));
        assert!(!library("lucide:Star?c=abcd"));
        assert!(library("lucide:Star"));
    }

    #[test]
    fn image_bounds() {
        for n in [15, 16, 32000, 32001] {
            let mut data = vec![0; n];
            data[..3].copy_from_slice(&[255, 216, 255]);
            let s = format!("data:image/jpeg;base64,{}", STANDARD.encode(data));
            assert_eq!(
                image(s.trim_end_matches('=')).is_some(),
                (16..=32000).contains(&n)
            );
        }
    }
}
