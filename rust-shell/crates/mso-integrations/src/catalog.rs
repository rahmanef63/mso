//! Provider definitions loaded from `catalog/providers/*.toml`.

use std::collections::HashSet;
use std::fmt;
use std::sync::OnceLock;

use serde::Deserialize;

use crate::google::{self, GoogleOperation};

/// One embedded file per provider, in the order the catalog lists them. This order is
/// `INFRA_PROVIDER_IDS` in `lib/infra/types.ts`.
const PROVIDER_FILES: &[(&str, &str)] = &[
    ("dokploy", include_str!("../catalog/providers/dokploy.toml")),
    (
        "cloudflare",
        include_str!("../catalog/providers/cloudflare.toml"),
    ),
    (
        "hostinger",
        include_str!("../catalog/providers/hostinger.toml"),
    ),
    (
        "composio",
        include_str!("../catalog/providers/composio.toml"),
    ),
    ("github", include_str!("../catalog/providers/github.toml")),
    ("vercel", include_str!("../catalog/providers/vercel.toml")),
    ("convex", include_str!("../catalog/providers/convex.toml")),
    ("resend", include_str!("../catalog/providers/resend.toml")),
    ("stripe", include_str!("../catalog/providers/stripe.toml")),
    ("clerk", include_str!("../catalog/providers/clerk.toml")),
    (
        "supabase",
        include_str!("../catalog/providers/supabase.toml"),
    ),
    (
        "telegram",
        include_str!("../catalog/providers/telegram.toml"),
    ),
    ("discord", include_str!("../catalog/providers/discord.toml")),
    ("doku", include_str!("../catalog/providers/doku.toml")),
    ("linear", include_str!("../catalog/providers/linear.toml")),
    ("mcp", include_str!("../catalog/providers/mcp.toml")),
    (
        "mso-password",
        include_str!("../catalog/providers/mso-password.toml"),
    ),
    (
        "openai-app",
        include_str!("../catalog/providers/openai-app.toml"),
    ),
    (
        "google-oauth-app",
        include_str!("../catalog/providers/google-oauth-app.toml"),
    ),
    (
        "google-search-console",
        include_str!("../catalog/providers/google-search-console.toml"),
    ),
    (
        "google-analytics",
        include_str!("../catalog/providers/google-analytics.toml"),
    ),
    (
        "custom-api",
        include_str!("../catalog/providers/custom-api.toml"),
    ),
    (
        "elevenlabs-mcp",
        include_str!("../catalog/providers/elevenlabs-mcp.toml"),
    ),
    (
        "openai-mcp",
        include_str!("../catalog/providers/openai-mcp.toml"),
    ),
];

const GOOGLE_OPERATIONS_FILE: &str = include_str!("../catalog/google-read-operations.json");

/// Ways a connection can be made. `direct` stores the credential in MSO; the other two
/// leave the credential with Composio or with the provider's own MCP server.
const SOURCE_IDS: &[&str] = &["direct", "composio", "native-mcp"];

/// The retired provider id that older stored rows and CLI calls may still use.
const CONVEX_LEGACY_PROVIDER_ID: &str = "convex-cloud";

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Provider {
    pub id: String,
    pub title: String,
    pub description: String,
    /// Shown as a featured provider in the setup picker.
    pub feature: bool,
    /// Connected through MSO's own Google OAuth flow; adds the Google catalog fields.
    #[serde(default)]
    pub native_google: bool,
    /// Every value a connection of this provider may store, in display order.
    #[serde(default)]
    pub fields: Vec<Field>,
    pub sources: Vec<Source>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Field {
    pub key: String,
    pub label: String,
    pub secret: bool,
    pub required: bool,
    #[serde(default)]
    pub placeholder: Option<String>,
    pub description: String,
    #[serde(default)]
    pub links: Vec<FieldLink>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct FieldLink {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub id: String,
    pub label: String,
    pub methods: Vec<Method>,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Method {
    pub id: String,
    pub label: String,
    pub scope: String,
    /// Keys of the provider fields this method asks for, in order. Absent means every
    /// provider field, exactly as declared.
    #[serde(default)]
    pub fields: Option<Vec<String>>,
    /// Marks every field this method asks for as required, whatever the provider
    /// declares. Used where one provider has several credential shapes.
    #[serde(default)]
    pub require_all: bool,
    pub guidance: Guidance,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Guidance {
    pub url: String,
    pub reference: String,
    pub steps: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CatalogError {
    pub file: String,
    pub message: String,
}

impl fmt::Display for CatalogError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}: {}", self.file, self.message)
    }
}

impl std::error::Error for CatalogError {}

fn error(file: &str, message: impl Into<String>) -> CatalogError {
    CatalogError {
        file: file.to_owned(),
        message: message.into(),
    }
}

#[derive(Debug, Clone)]
pub struct Catalog {
    providers: Vec<Provider>,
    google_operations: Vec<GoogleOperation>,
}

impl Catalog {
    /// The catalog compiled into this binary. Its files are checked by the crate's
    /// tests, so a broken file fails CI rather than a running server.
    pub fn builtin() -> &'static Catalog {
        static BUILTIN: OnceLock<Catalog> = OnceLock::new();
        BUILTIN.get_or_init(|| {
            Catalog::parse_builtin()
                .unwrap_or_else(|err| panic!("embedded integrations catalog: {err}"))
        })
    }

    /// Parses and checks the embedded files.
    pub fn parse_builtin() -> Result<Catalog, CatalogError> {
        let operations = google::parse_operations(GOOGLE_OPERATIONS_FILE)
            .map_err(|message| error("catalog/google-read-operations.json", message))?;
        Catalog::parse(PROVIDER_FILES, operations)
    }

    /// Parses provider files given as `(expected id, TOML text)` pairs, in catalog order.
    pub fn parse(
        files: &[(&str, &str)],
        google_operations: Vec<GoogleOperation>,
    ) -> Result<Catalog, CatalogError> {
        let mut providers = Vec::with_capacity(files.len());
        let mut seen = HashSet::new();
        for (expected_id, text) in files {
            let file = format!("catalog/providers/{expected_id}.toml");
            let provider: Provider =
                toml::from_str(text).map_err(|err| error(&file, err.to_string()))?;
            if provider.id != *expected_id {
                return Err(error(
                    &file,
                    format!("id is {:?}, expected {expected_id:?}", provider.id),
                ));
            }
            if !seen.insert(provider.id.clone()) {
                return Err(error(&file, "provider id appears twice"));
            }
            check_provider(&provider).map_err(|message| error(&file, message))?;
            providers.push(provider);
        }
        for operation in &google_operations {
            let known = providers
                .iter()
                .any(|p| p.native_google && p.id == operation.provider);
            if !known {
                return Err(error(
                    "catalog/google-read-operations.json",
                    format!(
                        "{} names provider {:?}, which is not a Google provider",
                        operation.name, operation.provider
                    ),
                ));
            }
        }
        Ok(Catalog {
            providers,
            google_operations,
        })
    }

    pub fn providers(&self) -> &[Provider] {
        &self.providers
    }

    /// Looks a provider up by id. The retired `convex-cloud` id resolves to `convex`,
    /// as `canonicalProviderId` does in TypeScript.
    pub fn provider(&self, id: &str) -> Option<&Provider> {
        let id = if id == CONVEX_LEGACY_PROVIDER_ID {
            "convex"
        } else {
            id
        };
        self.providers.iter().find(|p| p.id == id)
    }

    pub fn google_operations(&self) -> &[GoogleOperation] {
        &self.google_operations
    }
}

impl Method {
    /// The fields this method asks for, resolved against the provider definition.
    pub fn resolved_fields(&self, provider: &Provider) -> Vec<Field> {
        let Some(keys) = &self.fields else {
            return provider.fields.clone();
        };
        keys.iter()
            .filter_map(|key| provider.fields.iter().find(|f| &f.key == key))
            .map(|field| Field {
                required: field.required || self.require_all,
                ..field.clone()
            })
            .collect()
    }
}

fn check_provider(provider: &Provider) -> Result<(), String> {
    let mut field_keys = HashSet::new();
    for field in &provider.fields {
        if !field_keys.insert(field.key.as_str()) {
            return Err(format!("field {:?} appears twice", field.key));
        }
    }
    if provider.sources.is_empty() {
        return Err("a provider needs at least one source".into());
    }
    let mut source_ids = HashSet::new();
    for source in &provider.sources {
        if !SOURCE_IDS.contains(&source.id.as_str()) {
            return Err(format!(
                "unknown source {:?}; use one of {SOURCE_IDS:?}",
                source.id
            ));
        }
        if !source_ids.insert(source.id.as_str()) {
            return Err(format!("source {:?} appears twice", source.id));
        }
        if source.methods.is_empty() {
            return Err(format!("source {:?} has no methods", source.id));
        }
        let mut method_ids = HashSet::new();
        for method in &source.methods {
            if !method_ids.insert(method.id.as_str()) {
                return Err(format!(
                    "method {:?} appears twice in source {:?}",
                    method.id, source.id
                ));
            }
            for key in method.fields.iter().flatten() {
                if !field_keys.contains(key.as_str()) {
                    return Err(format!(
                        "method {:?} asks for unknown field {key:?}",
                        method.id
                    ));
                }
            }
            if method.guidance.steps.is_empty() {
                return Err(format!("method {:?} has no setup steps", method.id));
            }
        }
    }
    Ok(())
}
