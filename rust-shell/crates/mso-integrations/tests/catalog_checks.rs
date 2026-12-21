//! Mistakes in a provider file are refused with a message that names the file.

use mso_integrations::Catalog;

const BASE: &str = r#"
id = "example"
title = "Example"
description = "Example provider."
feature = false

[[fields]]
key = "apiKey"
label = "API key"
secret = true
required = false
description = "Example key."

[[sources]]
id = "direct"
label = "MSO direct"

[[sources.methods]]
id = "direct"
label = "Direct credential"
scope = "account"
fields = ["apiKey"]
require_all = true

[sources.methods.guidance]
url = "https://example.test"
reference = "https://example.test/docs"
steps = ["Create a key."]
"#;

fn parse(text: &str) -> Result<Catalog, String> {
    Catalog::parse(&[("example", text)], Vec::new()).map_err(|err| err.to_string())
}

#[test]
fn a_valid_file_parses_and_require_all_marks_fields_required() {
    let catalog = parse(BASE).expect("valid");
    let provider = catalog.provider("example").expect("present");
    let method = &provider.sources[0].methods[0];
    let fields = method.resolved_fields(provider);
    assert_eq!(fields.len(), 1);
    assert!(
        fields[0].required,
        "require_all overrides the declared value"
    );
    assert!(
        !provider.fields[0].required,
        "the provider definition is unchanged"
    );
}

#[test]
fn unknown_field_in_a_method_is_refused() {
    let err =
        parse(&BASE.replace(r#"fields = ["apiKey"]"#, r#"fields = ["apiToken"]"#)).unwrap_err();
    assert!(err.contains("catalog/providers/example.toml"), "{err}");
    assert!(err.contains("unknown field \"apiToken\""), "{err}");
}

#[test]
fn unknown_key_is_refused() {
    let err =
        parse(&BASE.replace("feature = false", "feature = false\nfeatured = true")).unwrap_err();
    assert!(err.contains("featured"), "{err}");
}

#[test]
fn unknown_source_is_refused() {
    let err = parse(&BASE.replace(
        "id = \"direct\"\nlabel = \"MSO direct\"",
        "id = \"oauth\"\nlabel = \"OAuth\"",
    ))
    .unwrap_err();
    assert!(err.contains("unknown source \"oauth\""), "{err}");
}

#[test]
fn id_must_match_the_file_name() {
    let err = Catalog::parse(&[("other", BASE)], Vec::new())
        .unwrap_err()
        .to_string();
    assert!(err.contains("expected \"other\""), "{err}");
}

#[test]
fn a_method_without_steps_is_refused() {
    let err = parse(&BASE.replace(r#"steps = ["Create a key."]"#, "steps = []")).unwrap_err();
    assert!(err.contains("no setup steps"), "{err}");
}
