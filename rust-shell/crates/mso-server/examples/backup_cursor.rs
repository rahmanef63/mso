//! Offline Linux probe for lib/memory-backup/history.ts. The fixture supplies
//! an open private history directory on stdin. Never open a snapshot or emit
//! its names. Compare only a digest of the page boundary and ordered IDs.
#[cfg(target_os = "linux")]
mod cursor {
    use nix::unistd::getuid;
    use ring::digest::{digest, SHA256};
    use std::{
        fs::{read_dir, File},
        os::{fd::AsRawFd, unix::fs::MetadataExt},
        time::{Duration, Instant},
    };

    fn sha(input: &[u8]) -> String {
        use std::fmt::Write;
        let mut out = String::with_capacity(64);
        for byte in digest(&SHA256, input).as_ref() {
            write!(out, "{byte:02x}").unwrap();
        }
        out
    }

    // Bun computes fractional milliseconds from two fields. Casting the
    // entire nanosecond timestamp to f64 first changes some revisions.
    fn millis(seconds: i64, nanos: i64) -> Option<String> {
        let ms = seconds as f64 * 1000.0 + nanos as f64 / 1e6;
        // Restrict the fixture to the decimal range common to JS and Rust.
        if !(1e12..1e13).contains(&ms) {
            return None;
        }
        // JSON serialization uses nearest-even ties, unlike f64 Display.
        let value = serde_json::to_string(&ms).ok()?;
        Some(value.strip_suffix(".0").unwrap_or(&value).to_owned())
    }

    fn stamp(dir: &File) -> Option<String> {
        let m = dir.metadata().ok()?;
        if !m.is_dir() || m.uid() != getuid().as_raw() || m.mode() & 0o077 != 0 {
            return None;
        }
        let modified = millis(m.mtime(), m.mtime_nsec())?;
        let changed = millis(m.ctime(), m.ctime_nsec())?;
        let values = format!(
            "[{},{},{modified},{changed}]",
            m.dev() as f64,
            m.ino() as f64
        );
        Some(sha(values.as_bytes()))
    }

    fn id(name: &[u8]) -> bool {
        name.len() == 36
            && name.iter().enumerate().all(|(i, byte)| match i {
                8 | 13 | 18 | 23 => *byte == b'-',
                _ => byte.is_ascii_hexdigit() && !byte.is_ascii_uppercase(),
            })
    }

    fn offset(value: &str) -> Option<usize> {
        if value.len() > 5 || !value.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        value.parse().ok().filter(|n| *n <= 32768)
    }

    pub fn page(dir: &File, raw: &str, expected: &str) -> Option<String> {
        let start = offset(raw)?;
        let revision = stamp(dir)?;
        if start > 0 && expected != revision {
            return None;
        }
        let mut entries = read_dir(format!("/proc/self/fd/{}", dir.as_raw_fd())).ok()?;
        let deadline = Instant::now() + Duration::from_secs(5);
        for _ in 0..start {
            if Instant::now() > deadline {
                return None;
            }
            entries.next()?.ok()?;
        }
        let mut ids = Vec::new();
        let mut scanned = 0;
        let mut finished = false;
        while ids.len() < 12 && scanned < 200 && Instant::now() <= deadline {
            let Some(entry) = entries.next() else {
                finished = true;
                break;
            };
            let name = entry.ok()?.file_name();
            scanned += 1;
            if id(name.as_encoded_bytes()) {
                ids.push(name.into_string().ok()?);
            }
        }
        let position = start + scanned;
        if stamp(dir)? != revision || (!finished && position >= 32768) {
            return None;
        }
        let next = (!finished).then_some(position);
        Some(sha(
            &serde_json::to_vec(&(ids, next, revision, scanned)).ok()?
        ))
    }

    #[cfg(test)]
    mod tests {
        use super::*;

        #[test]
        fn directory_identifiers_are_lowercase_and_fixed_width() {
            assert!(id(b"a1234567-1234-1234-1234-123456789abc"));
            assert!(!id(b"A1234567-1234-1234-1234-123456789abc"));
            assert!(!id(b"a1234567_1234-1234-1234-123456789abc"));
            assert!(!id(b"short"));
        }

        #[test]
        fn cursor_caps_and_fractional_time() {
            for bad in ["", "000000", "+1", "-0", "1.5", "32769"] {
                assert_eq!(offset(bad), None);
            }
            assert_eq!(offset("00001"), Some(1));
            assert_eq!(offset("32768"), Some(32768));
            assert_eq!(
                millis(1_800_000_000, 123_456_789).unwrap(),
                "1800000000123.4568"
            );
            assert_eq!(
                millis(1_800_000_000, 31_250_000).unwrap(),
                "1800000000031.25"
            );
            assert_eq!(millis(1_800_000_000, 31_250).unwrap(), "1800000000000.0312");
            assert_eq!(millis(1_800_000_000, 0).unwrap(), "1800000000000");
        }
    }
}

#[cfg(target_os = "linux")]
fn main() -> std::io::Result<()> {
    use std::{fs::File, io::stdin, os::fd::AsFd};
    let directory = File::from(stdin().as_fd().try_clone_to_owned()?);
    let mut args = std::env::args().skip(1);
    let offset = args.next().unwrap_or_default();
    let revision = args.next().unwrap_or_default();
    let result = cursor::page(&directory, &offset, &revision);
    println!("{}", result.as_deref().unwrap_or("hold"));
    Ok(())
}

#[cfg(not(target_os = "linux"))]
fn main() {
    eprintln!("The backup cursor fixture requires Linux");
    std::process::exit(2);
}
