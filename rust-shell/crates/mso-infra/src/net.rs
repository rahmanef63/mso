//! Outbound address policy for provider endpoints.
//!
//! Port of `isForbiddenProviderAddress` in `lib/host/ssrf.ts`. A provider URL that is not
//! loopback must resolve only to public addresses, and the request then connects to the
//! address that was checked, so a DNS answer cannot change between the check and the
//! connection.

use std::net::{IpAddr, Ipv4Addr, Ipv6Addr};

/// Hosts that are always treated as same-host loopback (the Dokploy-on-this-VPS case).
pub fn is_loopback_host(host: &str) -> bool {
    let host = host
        .trim_start_matches('[')
        .trim_end_matches(']')
        .to_ascii_lowercase();
    host == "localhost" || host == "127.0.0.1" || host == "::1"
}

/// True when a provider request must not connect to this address.
pub fn is_forbidden_address(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => is_forbidden_ipv4(v4),
        IpAddr::V6(v6) => is_forbidden_ipv6(v6),
    }
}

fn is_forbidden_ipv4(ip: Ipv4Addr) -> bool {
    let [a, b, c, _] = ip.octets();
    a == 0
        || a == 10
        || a == 127
        || (a == 100 && (64..=127).contains(&b))
        || (a == 169 && b == 254)
        || (a == 172 && (16..=31).contains(&b))
        || (a == 192 && b == 0 && c == 0)
        || (a == 192 && b == 0 && c == 2)
        || (a == 192 && b == 168)
        || (a == 198 && (b == 18 || b == 19))
        || (a == 198 && b == 51 && c == 100)
        || (a == 203 && b == 0 && c == 113)
        || a >= 224
}

fn is_forbidden_ipv6(ip: Ipv6Addr) -> bool {
    let bytes = ip.octets();
    if bytes.iter().all(|value| *value == 0) || ip == Ipv6Addr::LOCALHOST {
        return true;
    }
    let prefix_zero = bytes[..10].iter().all(|value| *value == 0);
    let mapped = (bytes[10] == 0xff && bytes[11] == 0xff) || (bytes[10] == 0 && bytes[11] == 0);
    if prefix_zero && mapped {
        return is_forbidden_ipv4(Ipv4Addr::new(bytes[12], bytes[13], bytes[14], bytes[15]));
    }
    (bytes[0] & 0xfe) == 0xfc
        || (bytes[0] == 0xfe && (bytes[1] & 0xc0) == 0x80)
        || bytes[0] == 0xff
        || (bytes[0] == 0x20 && bytes[1] == 0x01 && bytes[2] == 0x0d && bytes[3] == 0xb8)
        || (bytes[0] == 0x01 && bytes[1..8].iter().all(|value| *value == 0))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn forbidden(text: &str) -> bool {
        is_forbidden_address(text.parse().expect("test address"))
    }

    #[test]
    fn refuses_private_loopback_link_local_and_metadata() {
        for address in [
            "0.0.0.0",
            "10.1.2.3",
            "127.0.0.1",
            "100.64.0.1",
            "169.254.169.254",
            "172.16.0.1",
            "192.168.1.1",
            "198.18.0.1",
            "203.0.113.10",
            "224.0.0.1",
            "::",
            "::1",
            "::ffff:10.0.0.1",
            "fc00::1",
            "fe80::1",
            "ff02::1",
            "2001:db8::1",
        ] {
            assert!(forbidden(address), "{address} should be refused");
        }
    }

    #[test]
    fn allows_public_addresses() {
        for address in [
            "1.1.1.1",
            "93.184.216.34",
            "2606:4700::1111",
            "::ffff:1.1.1.1",
        ] {
            assert!(!forbidden(address), "{address} should be allowed");
        }
    }

    #[test]
    fn recognises_loopback_hosts() {
        assert!(is_loopback_host("localhost"));
        assert!(is_loopback_host("[::1]"));
        assert!(is_loopback_host("127.0.0.1"));
        assert!(!is_loopback_host("127.0.0.2"));
        assert!(!is_loopback_host("dokploy.example.com"));
    }
}
