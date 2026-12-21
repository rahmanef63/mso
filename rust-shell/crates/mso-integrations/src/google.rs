//! Native Google OAuth details that the catalog adds to Google providers.

use serde::Deserialize;
use serde_json::Value;
use url::Url;

/// The provider that holds the installation's own Google OAuth client.
pub const GOOGLE_APP_PROVIDER: &str = "google-oauth-app";

/// Where Google sends the user back after consent, relative to the public origin.
pub const GOOGLE_CALLBACK_PATH: &str = "/api/integrations/google/callback";

/// One read-only Google API call an agent may make through MSO.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct GoogleOperation {
    pub name: String,
    pub provider: String,
    pub description: String,
    /// JSON Schema for the call's input.
    pub input_schema: Value,
    pub read_only: bool,
}

pub(crate) fn parse_operations(text: &str) -> Result<Vec<GoogleOperation>, String> {
    let operations: Vec<GoogleOperation> =
        serde_json::from_str(text).map_err(|err| err.to_string())?;
    for operation in &operations {
        if !operation.read_only {
            return Err(format!("{} must be read-only", operation.name));
        }
        if operation.input_schema.get("type").and_then(Value::as_str) != Some("object") {
            return Err(format!(
                "{} input schema must be an object schema",
                operation.name
            ));
        }
    }
    Ok(operations)
}

/// The installation's public origin, from the value of `OS_PUBLIC_ORIGIN`.
///
/// Same rule as `googlePublicOrigin()` in TypeScript: the value must be an HTTPS origin
/// with no user name, password, path, query or fragment. Anything else gives `None`,
/// and the catalog then shows no Google callback URL.
pub fn public_origin(raw: Option<&str>) -> Option<String> {
    let url = Url::parse(raw?).ok()?;
    let has_query = url.query().is_some_and(|q| !q.is_empty());
    let has_fragment = url.fragment().is_some_and(|f| !f.is_empty());
    let has_credentials =
        !url.username().is_empty() || url.password().is_some_and(|p| !p.is_empty());
    if url.scheme() != "https" || has_credentials || has_query || has_fragment || url.path() != "/"
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}
