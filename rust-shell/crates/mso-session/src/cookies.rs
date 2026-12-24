//! `RequestCookies` in `lib/http/mso-fetch.ts`, for the two session cookie names.

const NAMES: [&str; 2] = ["__Host-session", "session"];

/// Every session cookie in the order Bun tries them, or `None` for a header that is not
/// ASCII: JavaScript and Rust read those bytes differently.
pub fn session_candidates(header: &str) -> Option<Vec<String>> {
    if !header.is_ascii() {
        return None;
    }
    let mut found = Vec::new();
    for wanted in NAMES {
        for part in header.split(';') {
            let Some((name, value)) = part.split_once('=') else {
                continue;
            };
            // Bun skips a pair that starts with "=", and a name that is only spaces.
            if name.trim() == wanted {
                found.push(decode_uri_component(value.trim()));
            }
        }
    }
    Some(found)
}

/// `decodeURIComponent`, keeping the raw text where JavaScript would throw.
fn decode_uri_component(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] != b'%' {
            out.push(bytes[at]);
            at += 1;
            continue;
        }
        let digit = |offset: usize| {
            bytes
                .get(at + offset)
                .and_then(|b| (*b as char).to_digit(16))
        };
        let (Some(high), Some(low)) = (digit(1), digit(2)) else {
            return raw.to_owned();
        };
        out.push((high * 16 + low) as u8);
        at += 3;
    }
    String::from_utf8(out).unwrap_or_else(|_| raw.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_order_that_bun_tries() {
        let header =
            "a=1; session=third;__Host-session = first ;__Host-session=second; =x; session";
        assert_eq!(
            session_candidates(header).unwrap(),
            ["first", "second", "third"]
        );
        assert_eq!(session_candidates("").unwrap(), [""; 0]);
        assert_eq!(
            session_candidates("SESSION=x; xsession=y").unwrap(),
            [""; 0]
        );
        assert_eq!(session_candidates("session=a=b").unwrap(), ["a=b"]);
        assert_eq!(session_candidates("theme=é; session=x"), None);
    }

    #[test]
    fn decodes_like_javascript() {
        for (raw, decoded) in [
            ("a%2Eb", "a.b"),
            ("a%2eb", "a.b"),
            ("a+b", "a+b"),
            ("%C3%A9", "é"),
            ("%2", "%2"),
            ("a%2Eb%zz", "a%2Eb%zz"),
            ("%FF", "%FF"),
            ("%C0%AF", "%C0%AF"),
            ("%ED%A0%80", "%ED%A0%80"),
            ("%+1", "%+1"),
        ] {
            assert_eq!(decode_uri_component(raw), decoded, "{raw}");
        }
    }
}
