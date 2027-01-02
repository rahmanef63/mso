//! The artcraft branch of `requiredRoleForRequest` and its session check.

use axum::http::{header, HeaderMap};
use mso_session::{Check, Role, SessionSource};
use std::time::{SystemTime, UNIX_EPOCH};

fn read_method(method: &str) -> bool {
    matches!(method, "GET" | "HEAD" | "OPTIONS")
}

fn is_job_path(path: &str) -> bool {
    path == "/api/v1/artcraft/jobs"
        || path
            .strip_prefix("/api/v1/artcraft/jobs/")
            .is_some_and(|rest| {
                !rest.is_empty()
                    && rest
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
            })
}

pub fn required_role(path: &str, method: &str) -> Role {
    if path == "/api/v1/artcraft" || path.starts_with("/api/v1/artcraft/") {
        if path == "/api/v1/artcraft/install" {
            return Role::Owner;
        }
        if is_job_path(path) {
            return if read_method(method) {
                Role::Viewer
            } else {
                Role::Operator
            };
        }
        if read_method(method)
            && matches!(
                path,
                "/api/v1/artcraft"
                    | "/api/v1/artcraft/capabilities"
                    | "/api/v1/artcraft/preview/artifact"
            )
        {
            return Role::Viewer;
        }
        return Role::Owner;
    }
    Role::Owner
}

fn rank(role: Role) -> u8 {
    match role {
        Role::Viewer => 0,
        Role::Operator => 1,
        Role::Owner => 2,
    }
}

pub fn role_allows(actual: Role, required: Role) -> bool {
    rank(actual) >= rank(required)
}

pub enum AuthDecision {
    Allowed,
    Denied,
    AskBun,
}

pub fn authorize(
    sessions: &SessionSource,
    headers: &HeaderMap,
    required: Role,
    now_ms: f64,
) -> AuthDecision {
    if std::env::var("NEXT_PUBLIC_OS_DEMO").as_deref() == Ok("1") {
        return AuthDecision::Denied;
    }
    let host = headers
        .get(header::HOST)
        .and_then(|value| value.to_str().ok());
    let cookie = headers
        .get(header::COOKIE)
        .and_then(|value| value.to_str().ok());
    match mso_session::check(sessions, host, cookie, now_ms) {
        Check::SignedIn(user) if role_allows(user.role, required) => AuthDecision::Allowed,
        Check::SignedIn(_) | Check::SignedOut => AuthDecision::Denied,
        Check::AskBun(_) => AuthDecision::AskBun,
    }
}

pub fn now_ms() -> Option<f64> {
    let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?;
    Some(now.as_millis() as f64)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn role_policy_matches_the_artcraft_branch() {
        assert_eq!(required_role("/api/v1/artcraft", "GET"), Role::Viewer);
        assert_eq!(required_role("/api/v1/artcraft", "HEAD"), Role::Viewer);
        assert_eq!(required_role("/api/v1/artcraft", "POST"), Role::Owner);
        assert_eq!(required_role("/api/v1/artcraft/", "GET"), Role::Owner);
        assert_eq!(required_role("/api/v1/artcraft/jobs", "GET"), Role::Viewer);
        assert_eq!(
            required_role("/api/v1/artcraft/jobs", "POST"),
            Role::Operator
        );
        assert_eq!(required_role("/api/v1/artcraft/jobs/", "GET"), Role::Owner);
        assert_eq!(
            required_role("/api/v1/artcraft/jobs/ac_1", "GET"),
            Role::Viewer
        );
        assert_eq!(
            required_role("/api/v1/artcraft/jobs/ac.1", "GET"),
            Role::Owner
        );
        assert_eq!(
            required_role("/api/v1/artcraft/jobs/ac_1/", "GET"),
            Role::Owner
        );
        assert_eq!(
            required_role("/api/v1/artcraft/preview/artifact", "GET"),
            Role::Viewer
        );
        assert_eq!(
            required_role("/api/v1/artcraft/preview/artifact/", "GET"),
            Role::Owner
        );
    }

    #[test]
    fn ranks_follow_viewer_operator_owner() {
        assert!(role_allows(Role::Owner, Role::Owner));
        assert!(role_allows(Role::Operator, Role::Viewer));
        assert!(!role_allows(Role::Viewer, Role::Operator));
    }
}
