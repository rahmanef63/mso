//! The Rust catalog must return exactly what the TypeScript host returns.
//!
//! `tests/fixtures/connection-catalog.json` is written by
//! `bun scripts/dump-integrations-catalog.ts`. The Vitest test
//! `lib/infra/integrations-catalog-fixture.test.ts` fails when the TypeScript catalog
//! changes without a new dump, and this test then fails until the TOML files match.

use mso_integrations::{public_origin, Catalog};
use serde_json::Value;

const FIXTURE: &str = include_str!("fixtures/connection-catalog.json");

fn fixture() -> Value {
    serde_json::from_str(FIXTURE).expect("fixture is JSON")
}

/// Compares item by item so a failure names the provider that differs.
fn assert_same_list(label: &str, rust: &Value, typescript: &Value) {
    let rust = rust.as_array().expect("rust output is a list");
    let typescript = typescript.as_array().expect("fixture is a list");
    let ids = |list: &[Value]| {
        list.iter()
            .map(|p| p["id"].as_str().unwrap_or("").to_owned())
            .collect::<Vec<_>>()
    };
    assert_eq!(ids(rust), ids(typescript), "{label}: provider order");
    for (r, t) in rust.iter().zip(typescript) {
        assert_eq!(r, t, "{label}: provider {}", t["id"]);
    }
}

#[test]
fn embedded_catalog_is_valid() {
    let catalog = Catalog::parse_builtin().expect("embedded catalog parses");
    assert_eq!(catalog.providers().len(), 21);
    assert_eq!(catalog.google_operations().len(), 6);
}

#[test]
fn definitions_match_typescript() {
    assert_same_list(
        "definitions",
        &Catalog::builtin().definitions(),
        &fixture()["definitions"],
    );
}

#[test]
fn catalog_without_public_origin_matches_typescript() {
    let rust = Catalog::builtin().connection_catalog(None);
    assert_same_list("withoutOrigin", &rust, &fixture()["withoutOrigin"]);
}

#[test]
fn catalog_with_public_origin_matches_typescript() {
    let rust = Catalog::builtin().connection_catalog(Some("https://mso.example.test"));
    assert_same_list("withOrigin", &rust, &fixture()["withOrigin"]);
}

#[test]
fn legacy_convex_id_resolves() {
    let catalog = Catalog::builtin();
    assert_eq!(
        catalog.provider("convex-cloud").map(|p| p.id.as_str()),
        Some("convex")
    );
    assert!(catalog.provider("unknown").is_none());
}

#[test]
fn public_origin_follows_the_typescript_rule() {
    assert_eq!(
        public_origin(Some("https://mso.example.test")),
        Some("https://mso.example.test".into())
    );
    assert_eq!(
        public_origin(Some("https://mso.example.test/")),
        Some("https://mso.example.test".into())
    );
    assert_eq!(
        public_origin(Some("https://MSO.Example.test:443")),
        Some("https://mso.example.test".into())
    );
    assert_eq!(
        public_origin(Some("https://mso.example.test:8443")),
        Some("https://mso.example.test:8443".into())
    );
    // An empty query or fragment is accepted, as the WHATWG parser reports both as "".
    assert_eq!(
        public_origin(Some("https://mso.example.test/?")),
        Some("https://mso.example.test".into())
    );
    assert_eq!(
        public_origin(Some("https://mso.example.test/#")),
        Some("https://mso.example.test".into())
    );
    for refused in [
        "",
        "mso.example.test",
        "http://mso.example.test",
        "https://mso.example.test/app",
        "https://mso.example.test/?a=1",
        "https://mso.example.test/#top",
        "https://user:pass@mso.example.test",
    ] {
        assert_eq!(
            public_origin(Some(refused)),
            None,
            "{refused:?} must be refused"
        );
    }
    assert_eq!(public_origin(None), None);
}
