//! Offline Linux parity probe. The fixture supplies an already pinned private
//! directory on stdin. No path, credentials, listener or audit sink is accepted.
//! Emit only a response digest or a refusal, never memory bytes.
#[cfg(target_os = "linux")]
mod snapshot {
    use nix::{
        errno::Errno,
        fcntl::{openat, OFlag},
        sys::stat::Mode,
        unistd::getuid,
    };
    use serde::Serialize;
    use serde_json::value::RawValue;
    use std::collections::HashMap;
    use std::{
        fs::File,
        os::unix::fs::{FileExt, MetadataExt},
    };

    const LIMIT: u64 = 2 * 1024 * 1024;

    #[derive(Debug, PartialEq)]
    pub enum Hold {
        Storage,
        Changed,
        Decode,
        Collection,
        Record,
    }

    #[derive(Serialize)]
    struct Memories {
        memories: Vec<Record>,
    }

    #[derive(Serialize)]
    #[serde(rename_all = "camelCase")]
    struct Record {
        id: String,
        text: Box<RawValue>,
        created_at: u64,
    }

    // serde_json's byte visitor decodes strings as WTF-8. JS strings
    // can contain lone UTF-16 units, including after slice(0, 500).
    struct Text;
    impl serde::de::Visitor<'_> for Text {
        type Value = Box<RawValue>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("a bounded memory string")
        }
        fn visit_bytes<E: serde::de::Error>(self, mut bytes: &[u8]) -> Result<Self::Value, E> {
            use std::fmt::Write;
            let mut out = String::from("\"");
            let mut units = 0;
            loop {
                let n = std::str::from_utf8(bytes).map_or_else(|e| e.valid_up_to(), str::len);
                let prefix = std::str::from_utf8(&bytes[..n]).map_err(E::custom)?;
                units += prefix.encode_utf16().count();
                if units > 500 {
                    return Err(E::custom("text exceeds 500 units"));
                }
                let escaped = serde_json::to_string(prefix).map_err(E::custom)?;
                out.push_str(&escaped[1..escaped.len() - 1]);
                match &bytes[n..] {
                    [] => break,
                    [0xed, b @ 0xa0..=0xbf, c @ 0x80..=0xbf, rest @ ..] => {
                        let unit = 0xd000 | (u16::from(*b & 63) << 6) | u16::from(*c & 63);
                        write!(out, "\\u{unit:04x}").map_err(E::custom)?;
                        units += 1;
                        bytes = rest;
                    }
                    _ => return Err(E::custom("invalid encoding")),
                }
            }
            out.push('"');
            RawValue::from_string(out).map_err(E::custom)
        }
    }

    fn text(raw: &str) -> Result<Box<RawValue>, Hold> {
        use serde::Deserializer;
        serde_json::Deserializer::from_str(raw)
            .deserialize_bytes(Text)
            .map_err(|_| Hold::Record)
    }

    fn record(row: &RawValue) -> Result<Record, Hold> {
        // JSON.parse retains the last occurrence of a repeated key.
        let fields: HashMap<String, &RawValue> =
            serde_json::from_str(row.get()).map_err(|_| Hold::Record)?;
        let get = |key: &str| fields.get(key).map(|v| v.get()).ok_or(Hold::Record);
        let id: String = serde_json::from_str(get("id")?).map_err(|_| Hold::Record)?;
        let suffix = id.strip_prefix("mem_").ok_or(Hold::Record)?;
        let timestamp: f64 = serde_json::from_str(get("createdAt")?).map_err(|_| Hold::Record)?;
        if !(1..=80).contains(&suffix.len())
            || !suffix
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || !(0.0..=9_007_199_254_740_991.0).contains(&timestamp)
            || timestamp.fract() != 0.0
        {
            return Err(Hold::Record);
        }
        Ok(Record {
            id,
            text: text(get("text")?)?,
            created_at: timestamp as u64,
        })
    }

    fn project(bytes: &[u8]) -> Result<Vec<u8>, Hold> {
        let raw = String::from_utf8_lossy(bytes);
        let root: &RawValue = serde_json::from_str(&raw).map_err(|_| Hold::Decode)?;
        let rows: Vec<&RawValue> =
            serde_json::from_str(root.get()).map_err(|_| Hold::Collection)?;
        if rows.len() > 1000 {
            return Err(Hold::Collection);
        }
        let mut memories = rows
            .into_iter()
            .map(record)
            .collect::<Result<Vec<_>, _>>()?;
        // Stable ties and a fixed field order match legacy-owner-memory.ts.
        memories.sort_by_key(|r| std::cmp::Reverse(r.created_at));
        serde_json::to_vec(&Memories { memories }).map_err(|_| Hold::Decode)
    }

    pub fn read(dir: &File) -> Result<Vec<u8>, Hold> {
        let uid = getuid().as_raw();
        let parent = dir.metadata().map_err(|_| Hold::Storage)?;
        if !parent.is_dir() || parent.uid() != uid || parent.mode() & 0o022 != 0 {
            return Err(Hold::Storage);
        }
        let flags = OFlag::O_RDONLY | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK | OFlag::O_CLOEXEC;
        let file = match openat(dir, "memory.json", flags, Mode::empty()) {
            Ok(fd) => File::from(fd),
            Err(Errno::ENOENT) => return project(b"[]"),
            Err(_) => return Err(Hold::Storage),
        };
        let stat = file.metadata().map_err(|_| Hold::Storage)?;
        if !stat.is_file()
            || stat.uid() != uid
            || stat.nlink() != 1
            || stat.mode() & 0o077 != 0
            || stat.len() > LIMIT
        {
            return Err(Hold::Storage);
        }
        let mut bytes = vec![0; stat.len() as usize];
        file.read_exact_at(&mut bytes, 0)
            .map_err(|_| Hold::Changed)?;
        let after = file.metadata().map_err(|_| Hold::Changed)?;
        if (stat.len(), stat.mtime(), stat.mtime_nsec())
            != (after.len(), after.mtime(), after.mtime_nsec())
        {
            return Err(Hold::Changed);
        }
        project(&bytes)
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use serde_json::json;

        #[test]
        fn projection_keeps_stable_ties_and_drops_extra_fields() {
            let raw=br#"[{"id":"mem_C","text":"z","createdAt":-0},{"id":"mem_b","text":"b","createdAt":2.0,"private":1},{"id":"mem_a","text":"a","createdAt":2}]"#;
            assert_eq!(project(raw).unwrap(),br#"{"memories":[{"id":"mem_b","text":"b","createdAt":2},{"id":"mem_a","text":"a","createdAt":2},{"id":"mem_C","text":"z","createdAt":0}]}"#);
        }

        #[test]
        fn one_invalid_record_holds_the_whole_collection() {
            let row = json!({"id":format!("mem_{}", "a".repeat(80)),"text":"🧪".repeat(250),"createdAt":9007199254740991u64});
            assert!(project(json!([row]).to_string().as_bytes()).is_ok());
            for (key, bad) in [
                ("id", json!("mem_")),
                ("id", json!("mem_a/")),
                ("text", json!("🧪".repeat(251))),
                ("createdAt", json!(-1)),
                ("createdAt", json!(1.25)),
                ("createdAt", json!(9007199254740992u64)),
            ] {
                let mut other = row.clone();
                other[key] = bad;
                assert_eq!(
                    project(json!([row, other]).to_string().as_bytes()),
                    Err(Hold::Record)
                );
            }
        }

        #[test]
        fn split_text_is_distinct_from_a_literal_backslash_escape() {
            let prefix = "x".repeat(499);
            let input = format!(r#""{prefix}\uD83E""#);
            assert_eq!(text(&input).unwrap().get(), format!(r#""{prefix}\ud83e""#));
            let mixed = r#""\udc00line\n\ud800x\"""#;
            assert_eq!(text(mixed).unwrap().get(), mixed);
            assert!(text(&format!(r#""{prefix}x\ud800""#)).is_err());
            let literal = r#""\\ud83e""#;
            assert_eq!(text(literal).unwrap().get(), literal);
            assert_eq!(text(r#""\ud83e\uddea""#).unwrap().get(), r#""🧪""#);
        }

        #[test]
        fn corruption_never_becomes_an_empty_success() {
            for raw in [r#"{"#, r#"[{"id":"mem_x","text":"\ud80z","createdAt":0}]"#] {
                assert_eq!(project(raw.as_bytes()), Err(Hold::Decode));
            }
            assert_eq!(project(b"{}"), Err(Hold::Collection));
        }
    }
}

#[cfg(target_os = "linux")]
fn main() -> Result<(), std::io::Error> {
    use ring::digest::{digest, SHA256};
    use std::{fs::File, io::stdin, os::fd::AsFd};
    let parent = File::from(stdin().as_fd().try_clone_to_owned()?);
    match snapshot::read(&parent) {
        Ok(bytes) => {
            for b in digest(&SHA256, &bytes).as_ref() {
                print!("{b:02x}");
            }
            println!();
        }
        Err(hold) => println!("hold:{hold:?}"),
    }
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("The owner memory fixture requires Linux");
    std::process::exit(2);
}
