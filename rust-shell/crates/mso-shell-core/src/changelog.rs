//! A fixed read for Settings. The request cannot name a file. Only an affirmative
//! decision from Bun in the same checkout enables the native response.
use crate::{
    origin::HostOrigin,
    proxy::{ForwardRequest, ProxyResponse},
};

pub const PATH: &str = "/api/changelog";

#[cfg(not(target_os = "linux"))]
pub fn respond(_: Option<&HostOrigin>, _: &ForwardRequest<'_>) -> Option<ProxyResponse> {
    None
}

#[cfg(target_os = "linux")]
pub fn respond(origin: Option<&HostOrigin>, req: &ForwardRequest<'_>) -> Option<ProxyResponse> {
    use std::os::unix::fs::MetadataExt;
    if req.method != "GET" || req.target.split('?').next() != Some(PATH) || !req.body.is_empty() {
        return None;
    }
    let cwd = std::fs::File::open(".").ok()?;
    let meta = cwd.metadata().ok()?;
    if !crate::native_auth::approve_changelog(origin?, req.cookie?, meta.dev(), meta.ino()) {
        return None;
    }
    let text = read(&cwd)?;
    let markdown = crate::fs_files::json_string(&text);
    Some(ProxyResponse {
        status: 200,
        content_type: "application/json".into(),
        extra_headers: vec![
            ("X-MSO-Native-Handler".into(), "changelog".into()),
            ("Cache-Control".into(), "no-store".into()),
        ],
        body: format!(r#"{{"markdown":{markdown},"generated":true}}"#).into_bytes(),
    })
}

#[cfg(target_os = "linux")]
fn read(cwd: &std::fs::File) -> Option<String> {
    use nix::{
        fcntl::{openat, OFlag},
        sys::stat::Mode,
    };
    use std::{fs::File, io::Read as _};
    let flags = OFlag::O_CLOEXEC | OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK | OFlag::O_RDONLY;
    let docs = openat(cwd, "docs", flags | OFlag::O_DIRECTORY, Mode::empty()).ok()?;
    let file = File::from(openat(docs, "CHANGELOG.md", flags, Mode::empty()).ok()?);
    if !file.metadata().ok()?.is_file() {
        return None;
    }
    // Bun slices by UTF-16 code unit. Read at most three bytes per unit
    // plus one scalar, delegating invalid input or a split surrogate to Bun.
    const LIMIT: usize = 40_000;
    let mut bytes = Vec::new();
    file.take((3 * LIMIT + 4) as u64)
        .read_to_end(&mut bytes)
        .ok()?;
    let prefix: Vec<_> = std::str::from_utf8(&bytes)
        .ok()?
        .encode_utf16()
        .take(LIMIT)
        .collect();
    String::from_utf16(&prefix).ok()
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::read;
    use std::{fs, os::unix::fs::symlink};

    #[test]
    fn fixed_components_and_utf16_boundary() {
        let dir = std::env::temp_dir().join(format!("mso-changelog-{}", std::process::id()));
        fs::create_dir(&dir).unwrap();
        let cwd = fs::File::open(&dir).unwrap();
        let docs = dir.join("docs");
        let file = docs.join("CHANGELOG.md");
        assert_eq!(read(&cwd), None);
        fs::create_dir(&docs).unwrap();
        let exact = "🚀".repeat(20_000);
        fs::write(&file, format!("{exact}ignored")).unwrap();
        assert_eq!(read(&cwd), Some(exact));
        fs::write(&file, format!("{}🚀", "A".repeat(39_999))).unwrap();
        assert_eq!(read(&cwd), None);
        fs::remove_file(&file).unwrap();
        symlink("../test", &file).unwrap();
        fs::write(dir.join("test"), "fixture").unwrap();
        assert_eq!(read(&cwd), None);
        fs::rename(&docs, dir.join("other")).unwrap();
        symlink("other", &docs).unwrap();
        assert_eq!(read(&cwd), None);
        fs::remove_dir_all(dir).unwrap();
    }
}
