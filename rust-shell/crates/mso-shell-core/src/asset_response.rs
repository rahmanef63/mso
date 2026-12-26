use crate::assets::{AssetRoot, ResolvedAsset};
use crate::http::{write_native_response, write_native_response_with_len, ParsedRequest};
use std::fs;
use std::io::{self, Read, Seek, SeekFrom};
use std::net::TcpStream;
use std::path::Path;
use std::time::UNIX_EPOCH;

struct Representation {
    file: fs::File,
    metadata: fs::Metadata,
    encoding: Option<&'static str>,
}

pub(crate) fn serve_file(
    root: &AssetRoot,
    stream: &mut TcpStream,
    req: &ParsedRequest,
    asset: &ResolvedAsset,
) -> io::Result<()> {
    let compressible = matches!(
        asset.content_type,
        "application/javascript; charset=utf-8"
            | "text/css; charset=utf-8"
            | "application/json; charset=utf-8"
            | "application/manifest+json; charset=utf-8"
            | "image/svg+xml"
            | "text/plain; charset=utf-8"
    );
    let opened = open_representation(
        root,
        asset,
        req.accept_encoding.as_deref().unwrap_or_default(),
        compressible,
    );
    let Ok(Representation { mut file, metadata, encoding }) = opened else {
        return write_native_response(stream, 500, "text/plain; charset=utf-8", &[], b"read error");
    };
    let Ok(len) = usize::try_from(metadata.len()) else {
        return write_native_response(stream, 500, "text/plain; charset=utf-8", &[], b"read error");
    };
    let cache = if asset.immutable {
        "public, max-age=31536000, immutable"
    } else {
        "public, max-age=300, must-revalidate"
    };
    let mut headers = vec![("Cache-Control".into(), cache.into())];
    if compressible {
        headers.push(("Vary".into(), "Accept-Encoding".into()));
    }
    if let Some(encoding) = encoding {
        headers.push(("Content-Encoding".into(), encoding.into()));
    } else {
        headers.push(("Accept-Ranges".into(), "bytes".into()));
    }
    let etag = make_etag(&metadata, encoding);
    let not_modified = req.if_none_match.as_deref().is_some_and(|header| {
        header == "*" || etag.as_deref().is_some_and(|tag| etag_matches(header, tag))
    });
    if let Some(etag) = etag {
        headers.push(("ETag".into(), etag));
    }
    if not_modified {
        return write_native_response(stream, 304, asset.content_type, &headers, &[]);
    }

    // If-Range needs a strong validator. This server issues weak ETags.
    let range = if req.method == "GET" && encoding.is_none() && !req.has_if_range {
        req.range.as_deref().and_then(|value| parse_range(value, len))
    } else {
        None
    };
    let (status, content_len) = match range {
        Some(ByteRange::Span { start, end }) => {
            file.seek(SeekFrom::Start(start as u64))?;
            headers.push(("Content-Range".into(), format!("bytes {start}-{end}/{len}")));
            (206, end - start + 1)
        }
        Some(ByteRange::Unsatisfiable) => {
            headers.push(("Content-Range".into(), format!("bytes */{len}")));
            return write_native_response(stream, 416, asset.content_type, &headers, &[]);
        }
        None => (200, len),
    };
    write_native_response_with_len(stream, status, asset.content_type, &headers, content_len, &[])?;
    if req.method == "GET" {
        // Bound the transfer even if the file grows after its metadata was read.
        io::copy(&mut file.take(content_len as u64), stream)?;
    }
    Ok(())
}

fn open_representation(
    root: &AssetRoot,
    asset: &ResolvedAsset,
    accept_encoding: &str,
    compressible: bool,
) -> io::Result<Representation> {
    let (file, metadata) = open_regular_file(&asset.path)?;
    if compressible {
        let mut candidates = [
            ("br", ".br", encoding_quality(accept_encoding, "br")),
            ("gzip", ".gz", encoding_quality(accept_encoding, "gzip")),
        ];
        if candidates[1].2 > candidates[0].2 {
            candidates.swap(0, 1);
        }
        for (encoding, suffix, quality) in candidates {
            if quality == 0.0 {
                continue;
            }
            let Some(path) = root.resolve_sidecar(asset, suffix) else { continue };
            let Ok((variant, variant_meta)) = open_regular_file(&path) else { continue };
            if matches!((variant_meta.modified(), metadata.modified()), (Ok(a), Ok(b)) if a >= b) {
                return Ok(Representation {
                    file: variant,
                    metadata: variant_meta,
                    encoding: Some(encoding),
                });
            }
        }
    }
    Ok(Representation { file, metadata, encoding: None })
}

fn open_regular_file(path: &Path) -> io::Result<(fs::File, fs::Metadata)> {
    let file = fs::File::open(path)?;
    let metadata = file.metadata()?;
    if !metadata.is_file() {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "expected regular asset"));
    }
    Ok((file, metadata))
}

fn encoding_quality(header: &str, encoding: &str) -> f32 {
    for entry in header.split(',') {
        let mut parts = entry.split(';').map(str::trim);
        if !parts.next().is_some_and(|name| name.eq_ignore_ascii_case(encoding)) {
            continue;
        }
        let quality = parts.filter_map(|param| param.split_once('='))
            .find(|(key, _)| key.trim().eq_ignore_ascii_case("q"));
        let Some((_, value)) = quality else { return 1.0 };
        return value.trim().parse::<f32>().ok()
            .filter(|q| (0.0..=1.0).contains(q))
            .unwrap_or(0.0);
    }
    0.0
}

fn make_etag(metadata: &fs::Metadata, encoding: Option<&str>) -> Option<String> {
    let millis = metadata.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis();
    let size = metadata.len();
    Some(match encoding {
        Some(encoding) => format!("W/\"{size:x}-{millis:x}-{encoding}\""),
        None => format!("W/\"{size:x}-{millis:x}\""),
    })
}

fn etag_matches(header: &str, etag: &str) -> bool {
    let etag = etag.strip_prefix("W/").unwrap_or(etag);
    header.split(',').map(str::trim).any(|tag| tag.strip_prefix("W/").unwrap_or(tag) == etag)
}

enum ByteRange {
    Span { start: usize, end: usize },
    Unsatisfiable,
}

fn parse_offset(value: &str) -> Option<usize> {
    if value.is_empty() || !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    Some(value.parse().unwrap_or(usize::MAX))
}

fn parse_range(value: &str, len: usize) -> Option<ByteRange> {
    let (unit, positions) = value.split_once('=')?;
    if !unit.eq_ignore_ascii_case("bytes") {
        return None;
    }
    let (first, last) = positions.split_once('-')?;
    if first.is_empty() {
        let suffix = parse_offset(last)?;
        return Some(if suffix == 0 || len == 0 {
            ByteRange::Unsatisfiable
        } else {
            ByteRange::Span { start: len.saturating_sub(suffix), end: len - 1 }
        });
    }
    let start = parse_offset(first)?;
    let end = if last.is_empty() { usize::MAX } else { parse_offset(last)? };
    if end < start {
        return None;
    }
    Some(if start >= len {
        ByteRange::Unsatisfiable
    } else {
        ByteRange::Span { start, end: end.min(len - 1) }
    })
}
