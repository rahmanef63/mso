//! MCP scope ceiling, ported from `lib/capabilities/scope-policy.ts`.
//!
//! This is the first Rust piece of the MCP authority kernel. Bun still serves
//! `/mcp` and `/oauth/*`; the Rust host forwards them. Until the MCP server moves
//! here, both runtimes must agree on the rule, and `security/mcp-scope-ceiling.tsv`
//! is the shared case table that the TypeScript and Rust tests both run.
//!
//! Rule: an absent, empty or unknown `OS_MCP_MAX_SCOPE` fails closed to `read`.
//! `write` and `exec` must be configured explicitly.

#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Scope {
    Read,
    Write,
    Exec,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Scope::Read => "read",
            Scope::Write => "write",
            Scope::Exec => "exec",
        }
    }
}

/// Effective deployment ceiling for a raw `OS_MCP_MAX_SCOPE` value.
pub fn ceiling_from(raw: Option<&str>) -> Scope {
    match raw.map(|v| v.trim().to_ascii_lowercase()).as_deref() {
        Some("write") => Scope::Write,
        Some("exec") => Scope::Exec,
        _ => Scope::Read,
    }
}

/// Ceiling read from this process environment.
pub fn configured_ceiling() -> Scope {
    ceiling_from(std::env::var("OS_MCP_MAX_SCOPE").ok().as_deref())
}

/// Never widens: the granted scope is the lower of what was asked and the ceiling.
pub fn clamp(asked: Scope, ceiling: Scope) -> Scope {
    asked.min(ceiling)
}

#[cfg(test)]
mod tests {
    use super::*;

    const CASES: &str = include_str!("../../../../security/mcp-scope-ceiling.tsv");

    fn parse_expected(value: &str) -> Scope {
        match value {
            "read" => Scope::Read,
            "write" => Scope::Write,
            "exec" => Scope::Exec,
            other => panic!("unknown expected scope {other:?}"),
        }
    }

    #[test]
    fn shared_case_table_matches_the_bun_rule() {
        let mut checked = 0;
        for line in CASES.lines() {
            if line.starts_with('#') || line.trim().is_empty() && !line.contains('\t') {
                continue;
            }
            let (expected, raw) = line.split_once('\t').expect("expected<TAB>raw");
            let input = if raw == "<unset>" { None } else { Some(raw) };
            assert_eq!(ceiling_from(input), parse_expected(expected), "OS_MCP_MAX_SCOPE={raw:?}");
            checked += 1;
        }
        assert!(checked >= 10, "case table looks truncated: {checked} rows");
    }

    #[test]
    fn clamp_never_widens() {
        assert_eq!(clamp(Scope::Exec, Scope::Read), Scope::Read);
        assert_eq!(clamp(Scope::Write, Scope::Exec), Scope::Write);
        assert_eq!(clamp(Scope::Read, Scope::Exec), Scope::Read);
        assert_eq!(clamp(Scope::Exec, Scope::Write).as_str(), "write");
    }
}
