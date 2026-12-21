//! The catalog as JSON, in the shape the TypeScript API returns today.

use serde_json::{json, Map, Value};

use crate::catalog::{Catalog, Field, Method, Provider};
use crate::google::{self, GOOGLE_APP_PROVIDER, GOOGLE_CALLBACK_PATH};

impl Catalog {
    /// Same JSON as `connectionCatalog()` in `lib/infra/connection-registry.ts`.
    ///
    /// `public_origin_setting` is the raw value of `OS_PUBLIC_ORIGIN`. It only affects the
    /// Google callback URL and the link back into MSO for Google providers.
    pub fn connection_catalog(&self, public_origin_setting: Option<&str>) -> Value {
        let origin = google::public_origin(public_origin_setting);
        let providers = self
            .providers()
            .iter()
            .map(|p| self.catalog_entry(p, origin.as_deref()));
        Value::Array(providers.collect())
    }

    /// Same JSON as `listInfraProviderDefinitions()` in `lib/infra/catalog.ts`.
    pub fn definitions(&self) -> Value {
        let definitions = self.providers().iter().map(|p| {
            json!({
                "id": p.id,
                "title": p.title,
                "description": p.description,
                "feature": p.feature,
                "fields": p.fields.iter().map(field_json).collect::<Vec<_>>(),
            })
        });
        Value::Array(definitions.collect())
    }

    fn catalog_entry(&self, provider: &Provider, origin: Option<&str>) -> Value {
        let mut entry = Map::new();
        entry.insert("id".into(), json!(provider.id));
        entry.insert("title".into(), json!(provider.title));
        entry.insert("description".into(), json!(provider.description));
        if provider.native_google {
            let operations: Vec<Value> = self
                .google_operations()
                .iter()
                .filter(|op| op.provider == provider.id)
                .map(|op| {
                    json!({
                        "name": op.name,
                        "provider": op.provider,
                        "description": op.description,
                        "inputSchema": op.input_schema,
                        "readOnly": op.read_only,
                    })
                })
                .collect();
            let callback = origin.map(|o| format!("{o}{GOOGLE_CALLBACK_PATH}"));
            let open_path = origin.map(|o| format!("{o}/integrations?provider={}", provider.id));
            entry.insert("nativeGoogle".into(), json!(true));
            entry.insert(
                "configurationOnly".into(),
                json!(provider.id == GOOGLE_APP_PROVIDER),
            );
            entry.insert("callbackUrl".into(), json!(callback));
            entry.insert("openPath".into(), json!(open_path));
            entry.insert("operations".into(), Value::Array(operations));
        }
        let sources = provider.sources.iter().map(|source| {
            json!({
                "id": source.id,
                "label": source.label,
                "methods": source.methods.iter().map(|m| method_json(provider, m)).collect::<Vec<_>>(),
            })
        });
        entry.insert("sources".into(), Value::Array(sources.collect()));
        Value::Object(entry)
    }
}

fn method_json(provider: &Provider, method: &Method) -> Value {
    json!({
        "id": method.id,
        "label": method.label,
        "scope": method.scope,
        "fields": method.resolved_fields(provider).iter().map(field_json).collect::<Vec<_>>(),
        "guidance": {
            "url": method.guidance.url,
            "reference": method.guidance.reference,
            "steps": method.guidance.steps,
        },
    })
}

fn field_json(field: &Field) -> Value {
    let mut out = Map::new();
    out.insert("key".into(), json!(field.key));
    out.insert("label".into(), json!(field.label));
    out.insert("secret".into(), json!(field.secret));
    out.insert("required".into(), json!(field.required));
    if let Some(placeholder) = &field.placeholder {
        out.insert("placeholder".into(), json!(placeholder));
    }
    out.insert("description".into(), json!(field.description));
    if !field.links.is_empty() {
        let links = field
            .links
            .iter()
            .map(|l| json!({ "label": l.label, "url": l.url }));
        out.insert("links".into(), Value::Array(links.collect()));
    }
    Value::Object(out)
}
