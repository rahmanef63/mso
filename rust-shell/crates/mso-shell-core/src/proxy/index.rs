use super::{RoutePolicy, ROUTE_POLICIES};
use std::collections::HashMap;
use std::sync::LazyLock;

#[derive(Default)]
struct Index {
    exact: HashMap<&'static str, &'static RoutePolicy>,
    families: Vec<&'static RoutePolicy>,
}

impl Index {
    fn build(policies: &'static [RoutePolicy]) -> Self {
        let mut index = Self::default();
        for policy in policies {
            if policy.prefix {
                index.families.push(policy);
            } else {
                index.exact.insert(policy.path, policy);
            }
        }
        index
    }

    fn lookup(&self, path: &str) -> Option<RoutePolicy> {
        self.exact
            .get(path)
            .copied()
            .or_else(|| {
                self.families
                    .iter()
                    .copied()
                    .filter(|p| path.starts_with(p.path))
                    .max_by_key(|p| p.path.len())
            })
            .copied()
    }
}

// Index declarations only. Authorization and request data stay per connection.
pub(super) fn lookup(path: &str) -> Option<RoutePolicy> {
    static INDEX: LazyLock<Index> = LazyLock::new(|| Index::build(ROUTE_POLICIES));
    INDEX.lookup(path)
}

#[cfg(test)]
mod tests {
    use super::super::match_route_policy;
    use super::*;
    use crate::managed::has_dot_segment;

    fn before(target: &str) -> Option<RoutePolicy> {
        let path = target.split('?').next().unwrap();
        let dot = target
            .split(['?', '#'])
            .next()
            .unwrap()
            .split(['/', '\\'])
            .any(|s| {
                matches!(
                    s.to_ascii_lowercase().replace("%2e", ".").as_str(),
                    "." | ".."
                )
            });
        assert_eq!(has_dot_segment(target), dot, "{target}");
        if dot || path.contains("..") || path.contains('\\') {
            return None;
        }
        if let Some(id) = path.strip_prefix("/api/v1/artcraft/jobs/") {
            if id.is_empty() || id.contains('/') {
                return None;
            }
        }
        ROUTE_POLICIES
            .iter()
            .copied()
            .filter(|p| {
                if p.prefix {
                    path.starts_with(p.path)
                } else {
                    path == p.path
                }
            })
            .max_by_key(|p| (!p.prefix, p.path.len()))
    }

    fn compare(target: &str) {
        let fields = |p: RoutePolicy| {
            (
                p.path,
                p.prefix,
                p.methods,
                p.max_body_bytes,
                p.forward_authorization,
            )
        };
        assert_eq!(
            match_route_policy(target).map(fields),
            before(target).map(fields),
            "{target}"
        );
    }

    #[test]
    fn indexed_policy_matches_linear_selection_for_all_declarations() {
        for p in ROUTE_POLICIES {
            for suffix in [
                "",
                "?next=/../x",
                "fixture",
                "id/?a=1",
                "/child",
                "%2E%2e/x",
                "/.%2E",
                "/%2e.",
                "/./x",
                "\\x",
                ".js",
                "/x#%2e",
                "x/sub",
                "/%2F",
                "//",
                "/%252E",
                "/éntré",
            ] {
                compare(&format!("{}{suffix}", p.path));
            }
            compare(&p.path[..p.path.len() - 1]);
            compare(&p.path.to_uppercase());
        }
    }

    #[test]
    fn exact_then_longest_prefix_then_last_declaration_wins() {
        const FAMILY: RoutePolicy = RoutePolicy {
            path: "/f/",
            prefix: true,
            methods: &["GET"],
            max_body_bytes: 1,
            forward_authorization: false,
        };
        const FIXTURE: &[RoutePolicy] = &[
            FAMILY,
            RoutePolicy {
                path: "/f/x/",
                max_body_bytes: 2,
                ..FAMILY
            },
            RoutePolicy {
                path: "/f/x/a",
                prefix: false,
                max_body_bytes: 3,
                ..FAMILY
            },
            RoutePolicy {
                path: "/f/x/a",
                prefix: false,
                max_body_bytes: 4,
                ..FAMILY
            },
            RoutePolicy {
                path: "/f/x/",
                max_body_bytes: 5,
                ..FAMILY
            },
            FAMILY,
        ];
        let index = Index::build(FIXTURE);
        assert_eq!(index.lookup("/f/x/a").unwrap().max_body_bytes, 4);
        assert_eq!(index.lookup("/f/x/ab").unwrap().max_body_bytes, 5);
        assert_eq!(index.lookup("/f/y").unwrap().max_body_bytes, 1);
        assert!(index.lookup("/f").is_none());
    }

    #[test]
    fn mixed_literal_and_encoded_dot_segments_keep_the_same_boundary() {
        let pieces = [
            "", ".", "%2E", "%2e", "%252e", "/", "\\", "#", "?", "%", "x", "ø",
        ];
        for a in pieces {
            for b in pieces {
                for c in pieces {
                    compare(&format!("/api/v1/features/{a}{b}{c}/x"));
                }
            }
        }
    }
}
