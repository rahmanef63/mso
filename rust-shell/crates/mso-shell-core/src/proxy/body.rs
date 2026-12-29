// Restore the body in the existing bounded wire buffer, including chunked replies.
pub(super) fn into_body(mut raw: Vec<u8>, mut cursor: usize, chunked: bool) -> Option<Vec<u8>> {
    if !chunked {
        let len = raw.len().checked_sub(cursor)?;
        raw.copy_within(cursor.., 0);
        raw.truncate(len);
        return Some(raw);
    }
    let mut dst = 0;
    loop {
        let rest = raw.get(cursor..)?;
        let end = rest.windows(2).position(|w| w == b"\r\n")?;
        let line = std::str::from_utf8(&rest[..end]).ok()?;
        let size = line.split(';').next()?;
        if !size.bytes().all(|b| b.is_ascii_hexdigit()) {
            return None;
        }
        let len = usize::from_str_radix(size, 16).ok()?;
        cursor += end + 2;
        if len == 0 {
            // Allow optional trailers, but never return an incomplete wire response.
            let trailers = raw.get(cursor..)?;
            if trailers != b"\r\n" {
                let fields = std::str::from_utf8(trailers.strip_suffix(b"\r\n\r\n")?).ok()?;
                for field in fields.split("\r\n") {
                    let (key, value) = field.split_once(':')?;
                    if !crate::http::is_token(key)
                        || value.chars().any(char::is_control)
                        || key.eq_ignore_ascii_case("content-length")
                        || key.eq_ignore_ascii_case("transfer-encoding")
                    {
                        return None;
                    }
                }
            }
            raw.truncate(dst);
            return Some(raw);
        }
        let end = cursor.checked_add(len)?;
        let next = end.checked_add(2)?;
        if raw.get(end..next)? != b"\r\n" {
            return None;
        }
        raw.copy_within(cursor..end, dst);
        cursor = next;
        dst += len;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn body_reuses_allocation_and_stays_binary_clean() {
        for (chunked, wire) in [
            (false, b"hdr\0abc".to_vec()),
            (
                true,
                b"hdr2;ext=ok\r\n\0a\r\n2\r\nbc\r\n0\r\nX-Trailer: x\r\n\r\n".to_vec(),
            ),
        ] {
            let before = wire.as_ptr();
            let body = into_body(wire, 3, chunked).unwrap();
            assert_eq!(body.as_ptr(), before);
            assert_eq!(body, b"\0abc");
        }
    }

    #[test]
    fn incomplete_and_overflowing_chunks_fail_closed() {
        for wire in [
            "0\r\n",
            "1\r\nz",
            "z\r\n",
            "ffffffffffffffff\r\n",
            "1\r\nx\r\n",
        ] {
            assert!(into_body(wire.as_bytes().to_vec(), 0, true).is_none());
        }
    }
}
