use super::*;
use mso_shell_core::ownership::{method_owner, Owner};
use serde_json::{json, Value};

fn entry() -> Value {
    json!({"id":"demo","title":" Demo ","origin":"https://demo.test",
        "placements":["workflows","shell"],"renderer":"iframe","environment":"preview",
        "presentation":"inline","startPath":"/editor","externalAuthPath":"/login?example=1"})
}

#[test]
fn only_explicit_settings_reads_change_owner() {
    for path in [SHELL_APPS, WORKFLOW_EMBEDS] {
        assert_eq!(method_owner("GET", path), Owner::Rust);
        for method in ["HEAD", "POST", "DELETE", "PATCH", "OPTIONS"] {
            assert_eq!(method_owner(method, path), Owner::Bun);
        }
        assert_eq!(
            method_owner("GET", &format!("{path}/demo/session")),
            if path == SHELL_APPS {
                Owner::Rust
            } else {
                Owner::Bun
            }
        );
    }
    for path in [
        "/api/v1/shell-apps/demo/session",
        "/api/v1/shell-apps/demo/session/",
        "/api/v1/shell-apps/[id]/session",
    ] {
        assert_eq!(method_owner("GET", path), Owner::Rust, "{path}");
        for method in ["HEAD", "POST", "DELETE", "PATCH", "OPTIONS"] {
            assert_eq!(method_owner(method, path), Owner::Bun, "{method} {path}");
        }
    }
    for path in [
        "/api/v1/shell-apps/demo/domain",
        "/api/v1/shell-apps/demo/session/extra",
        "/api/v1/shell-apps//session",
    ] {
        assert_eq!(method_owner("GET", path), Owner::Bun, "{path}");
    }
}

#[test]
fn one_generation_preserves_source_revision_and_admission_order() {
    let mut bad = entry();
    bad["sandbox"] = json!("allow-top-navigation");
    let mut duplicate = entry();
    duplicate["title"] = json!("new");
    let mut rows = vec![bad, entry(), duplicate];
    rows.resize(16, Value::Null);
    let mut late = entry();
    late["id"] = json!("late");
    rows.push(late);
    let raw = json!(rows).to_string();
    let registry = Registry::parse(&raw, true);
    assert_ne!(
        registry.revision,
        Registry::parse(&(raw + " "), true).revision
    );
    let apps = registry.apps();
    assert_eq!(apps.len(), 1);
    assert_eq!(apps[0].title, "Demo");
}

#[test]
fn exact_origin_is_checked_before_same_hostname_and_only_workflows_keep_its_url() {
    let store = Registry::parse(&json!([entry()]).to_string(), true);
    let apps = store.apps();
    let a = &apps[0];
    let near = Url::parse("https://demo.test.:8080").unwrap();
    let blocked = workflow(a, std::slice::from_ref(&near)).unwrap();
    assert_eq!(blocked.blocked, Some(true));
    assert!(blocked.url.is_none() && blocked.login_url.is_none());
    let both = [near, a.origin.clone()];
    let own = workflow(a, &both).unwrap();
    assert_eq!(own.renderer, "remote");
    assert_eq!(
        own.login_url.as_deref(),
        Some("https://demo.test/login?example=1")
    );
    let shell = shell(a, &both, None).unwrap();
    assert!(shell.url.is_none());
    assert_eq!(shell.definition.url, "https://demo.test/editor");
    let other = Url::parse("https://other.demo.test").unwrap();
    assert_eq!(scope(&a.origin, &[other]), Scope::Separate);
}

#[test]
fn fallback_requires_plain_https_without_raw_dot_segments() {
    for raw in [
        "http://example.test",
        "https://a:b@example.test",
        "https://example.test/?q=1",
        "https://example.test/#demo",
        "https://example.test/editor/../",
        "https://example.test//x",
    ] {
        assert!(App::n8n(raw).is_none());
    }
    assert_eq!(
        App::n8n(" https://example.test/demo ").unwrap().start,
        "/demo"
    );
}

#[test]
fn loopback_upstream_requires_one_shell_placement_and_an_explicit_port() {
    let mut v = entry();
    v["sessionUpstream"] = json!("http://localhost:8910");
    for (placements, valid) in [
        (json!(["shell", "workflows"]), false),
        (json!(["shell", "shell"]), false),
        (json!(["shell"]), true),
    ] {
        v["placements"] = placements;
        assert_eq!(
            Registry::parse(&json!([v]).to_string(), true).apps().len(),
            usize::from(valid)
        );
    }
    for url in [
        "http://localhost:80",
        "http://localhost:8910/path",
        "http://other.test:8910",
        "https://localhost:8910",
    ] {
        v["sessionUpstream"] = json!(url);
        assert!(Registry::parse(&json!([v]).to_string(), true)
            .apps()
            .is_empty());
    }
}
