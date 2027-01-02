//! Read-only projection of `~/.mso/private/infra-providers.json` for standalone
//! owner reads. Mirrors `lib/infra/connection-storage.ts`, `identity.ts`,
//! `connection-registry.ts`, `connection-service.ts` and `connection-variables.ts`
//! using the committed provider catalog in `mso-integrations`.

use crate::jsjson::{self, integer, js_trim, safe_integer, utf16_len, J};
use mso_integrations::{Catalog, Field};
use std::collections::HashSet;
use std::env;
use std::fs::OpenOptions;
use std::io::Read;
use std::path::PathBuf;

const MAX_STORE: u64 = 1024 * 1024;
const EMPTY_INSTANCE: &str = "00000000-0000-4000-8000-000000000000";

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) enum Error {
    Api {
        code: String,
        status: u16,
    },
    /// A JavaScript TypeError or unsupported shape. The route maps it to its
    /// generic failure code.
    Unexpected,
}

pub(crate) type Result<T> = std::result::Result<T, Error>;

pub(crate) fn api(code: &str, status: u16) -> Error {
    Error::Api {
        code: code.to_owned(),
        status,
    }
}

pub(crate) struct State {
    root: J,
}

pub(crate) fn expand_store_path(raw: &str, home: &str) -> Result<String> {
    if raw.contains('\0') {
        return Err(Error::Unexpected);
    }
    if raw == "~" {
        return Ok(home.to_owned());
    }
    if let Some(rest) = raw.strip_prefix("~/") {
        return Ok(crate::status::join_home(home, rest));
    }
    Ok(raw.to_owned())
}

fn store_path(home: &str) -> Result<PathBuf> {
    let raw = match env::var("OS_INFRA_STORE") {
        Ok(value) => value,
        Err(env::VarError::NotPresent) => format!("{home}/.mso/private/infra-providers.json"),
        Err(_) => return Err(Error::Unexpected),
    };
    Ok(PathBuf::from(expand_store_path(&raw, home)?))
}

fn read_raw(home: &str) -> Result<Option<J>> {
    let path = store_path(home)?;
    let mut options = OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = match options.open(&path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(_) => return Err(api("invalid_or_unsafe_integration_store", 400)),
    };
    let metadata = match file.metadata() {
        Ok(metadata) => metadata,
        Err(_) => return Err(api("invalid_or_unsafe_integration_store", 400)),
    };
    let uid_ok = {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            metadata.uid() == nix::unistd::Uid::current().as_raw()
        }
        #[cfg(not(unix))]
        {
            true
        }
    };
    let mode_ok = {
        #[cfg(unix)]
        {
            use std::os::unix::fs::MetadataExt;
            metadata.mode() & 0o077 == 0
        }
        #[cfg(not(unix))]
        {
            true
        }
    };
    if !metadata.is_file()
        || metadata.len() < 1
        || metadata.len() > MAX_STORE
        || !mode_ok
        || !uid_ok
    {
        return Err(api("invalid_or_unsafe_integration_store", 400));
    }
    let mut bytes = Vec::new();
    if file.take(MAX_STORE + 1).read_to_end(&mut bytes).is_err() || bytes.len() as u64 > MAX_STORE {
        return Err(api("invalid_or_unsafe_integration_store", 400));
    }
    let text = String::from_utf8_lossy(&bytes);
    let raw = jsjson::parse(text.as_bytes())
        .map_err(|_| api("invalid_or_unsafe_integration_store", 400))?;
    if !matches!(raw, J::Obj(_)) {
        return Err(api("invalid_or_unsafe_integration_store", 400));
    }
    Ok(Some(raw))
}

pub(crate) fn read_state(home: &str) -> Result<State> {
    let raw = read_raw(home)?;
    match raw {
        None => Ok(State {
            root: empty_state(),
        }),
        Some(root) => {
            if let Some(version) = root.get("version") {
                if version.as_f64() == Some(2.0) {
                    let mut root = root;
                    validate(&mut root)?;
                    return Ok(State { root });
                }
                return Err(api("unsupported_store_version", 400));
            }
            Ok(State {
                root: legacy_projection(&root)?,
            })
        }
    }
}

fn empty_state() -> J {
    J::obj(vec![
        ("version", J::num(2.0)),
        ("instanceId", J::str(EMPTY_INSTANCE)),
        ("defaultUser", J::Null),
        ("users", J::Obj(Vec::new())),
        ("bindings", J::Arr(Vec::new())),
    ])
}

fn is_reserved(value: &str) -> bool {
    matches!(value, "__proto__" | "constructor" | "prototype")
}

fn valid_identity(value: &str) -> bool {
    let bytes = value.as_bytes();
    if bytes.is_empty() || bytes.len() > 64 || is_reserved(value) {
        return false;
    }
    if !bytes[0].is_ascii_alphanumeric() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
}

pub(crate) fn identity(value: Option<&J>, name: &str) -> Result<String> {
    match value {
        Some(J::Str(text)) if valid_identity(text) => Ok(text.clone()),
        _ => Err(api(&format!("invalid_{name}"), 400)),
    }
}

fn is_infra_provider(id: &str) -> bool {
    id == "convex-cloud"
        || Catalog::builtin()
            .providers()
            .iter()
            .any(|provider| provider.id == id)
}

fn truthy_prop(value: &J, key: &str) -> Result<bool> {
    value
        .prop(key)
        .map_err(|_| Error::Unexpected)
        .map(|v| v.is_some_and(J::truthy))
}

fn is_finite_number(value: Option<&J>) -> bool {
    matches!(value, Some(J::Num(number)) if number.is_finite())
}

fn is_safe_integer(value: Option<&J>) -> bool {
    matches!(value, Some(J::Num(number)) if safe_integer(*number))
}

fn is_https(value: Option<&J>) -> bool {
    matches!(value, Some(J::Str(text)) if text.starts_with("https://"))
}

fn is_hex64(value: Option<&J>) -> bool {
    matches!(value, Some(J::Str(text)) if text.len() == 64 && text.bytes().all(|b| matches!(b, b'a'..=b'f' | b'0'..=b'9')))
}

fn js_whitespace_or_control(text: &str) -> bool {
    text.chars()
        .any(|ch| ch == '\u{7f}' || ch <= '\u{1f}' || js_trim(&ch.to_string()).is_empty())
}

fn valid_google_token(value: Option<&J>) -> bool {
    matches!(value, Some(J::Str(text)) if utf16_len(text) <= 16384 && !js_whitespace_or_control(text))
}

fn valid_mcp_token(value: Option<&J>) -> bool {
    matches!(value, Some(J::Str(text)) if utf16_len(text) <= 16384 && text.chars().all(|ch| matches!(ch as u32, 0x21..=0x7e)))
}

fn validate_runtime(connection: &J) -> Result<()> {
    validate_google_runtime(connection)?;
    validate_mcp_runtime(connection)
}

fn validate_google_runtime(connection: &J) -> Result<()> {
    let has_oauth = truthy_prop(connection, "googleOAuth")?;
    let has_pending = truthy_prop(connection, "googlePending")?;
    if !has_oauth && !has_pending {
        return Ok(());
    }
    let fail = || api("invalid_google_runtime_store", 400);
    let provider = connection
        .get("provider")
        .and_then(J::as_str)
        .unwrap_or_default();
    let is_google = matches!(provider, "google-search-console" | "google-analytics");
    let direct = connection.get("source").and_then(J::as_str) == Some("direct");
    let oauth2 = connection.get("authMethod").and_then(J::as_str) == Some("oauth2");
    let shared = truthy_prop(connection, "sharedFrom")?;
    if !is_google || !direct || !oauth2 || shared {
        return Err(fail());
    }
    if has_oauth {
        let grant = connection.get("googleOAuth").ok_or_else(fail)?;
        let scopes_ok = matches!(grant.get("scopes"), Some(J::Arr(scopes))
            if scopes.len() <= 30
                && scopes.iter().all(|scope| matches!(scope, J::Str(text) if utf16_len(text) <= 256)));
        let ok = truthy_prop(grant, "redirectUri").map_err(|_| fail())?
            && truthy_prop(grant, "appConnection").map_err(|_| fail())?
            && truthy_prop(grant, "appUid").map_err(|_| fail())?
            && is_safe_integer(grant.get("appRevision"))
            && truthy_prop(grant, "subject").map_err(|_| fail())?
            && truthy_prop(grant, "email").map_err(|_| fail())?
            && scopes_ok
            && is_finite_number(grant.get("expiresAt"))
            && is_finite_number(grant.get("updatedAt"))
            && matches!(
                grant.get("state").and_then(J::as_str),
                Some("connected" | "reauthorization-required")
            );
        if !ok
            || !valid_google_token(grant.get("accessToken"))
            || !valid_google_token(grant.get("refreshToken"))
        {
            return Err(fail());
        }
    }
    if has_pending {
        let pending = connection.get("googlePending").ok_or_else(fail)?;
        let actor = pending.get("actor");
        let actor_ok = actor.is_some_and(J::truthy)
            && match actor {
                Some(actor) => {
                    let device = truthy_prop(actor, "deviceId").map_err(|_| fail())?;
                    let epoch = matches!(actor.get("cookieEpoch"), Some(J::Str(_)));
                    let scope = truthy_prop(actor, "cookieScope").map_err(|_| fail())?;
                    let expires = is_finite_number(actor.get("sessionExpiresAt"));
                    device && epoch && scope && expires
                }
                None => false,
            };
        let ok = is_hex64(pending.get("stateHash"))
            && is_hex64(pending.get("bindingHash"))
            && matches!(
                pending.get("verifier"),
                Some(J::Str(text)) if (43..=128).contains(&text.len())
                    && text.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            )
            && is_finite_number(pending.get("expiresAt"))
            && is_safe_integer(pending.get("connectionRevision"))
            && is_safe_integer(pending.get("appRevision"))
            && truthy_prop(pending, "redirectUri").map_err(|_| fail())?
            && truthy_prop(pending, "connectionUid").map_err(|_| fail())?
            && truthy_prop(pending, "appUid").map_err(|_| fail())?
            && truthy_prop(pending, "appConnection").map_err(|_| fail())?
            && actor_ok;
        if !ok {
            return Err(fail());
        }
    }
    Ok(())
}

fn validate_mcp_runtime(connection: &J) -> Result<()> {
    let has_oauth = truthy_prop(connection, "mcpOAuth")?;
    let has_pending = truthy_prop(connection, "mcpPending")?;
    if !has_oauth && !has_pending {
        return Ok(());
    }
    let provider = connection
        .get("provider")
        .and_then(J::as_str)
        .unwrap_or_default();
    let uses = matches!(provider, "mcp" | "elevenlabs-mcp" | "openai-mcp")
        && connection.get("source").and_then(J::as_str) == Some("direct")
        && connection.get("authMethod").and_then(J::as_str) == Some("oauth2");
    let shared = truthy_prop(connection, "sharedFrom")?;
    let mut valid = uses && !shared;
    if has_oauth {
        let grant = connection
            .get("mcpOAuth")
            .ok_or_else(|| api("invalid_mcp_runtime_store", 400))?;
        let refresh = match grant.get("refreshToken") {
            Some(J::Null) => true,
            _ => valid_mcp_token(grant.get("refreshToken")),
        };
        let ok = truthy_prop(grant, "id").map_err(|_| Error::Unexpected)?
            && is_https(grant.get("endpoint"))
            && is_https(grant.get("tokenEndpoint"))
            && truthy_prop(grant, "clientId").map_err(|_| Error::Unexpected)?
            && valid_mcp_token(grant.get("accessToken"))
            && refresh
            && matches!(
                grant.get("state").and_then(J::as_str),
                Some("connected" | "reauthorization-required")
            );
        valid = valid && ok;
    }
    if has_pending {
        let pending = connection
            .get("mcpPending")
            .ok_or_else(|| api("invalid_mcp_runtime_store", 400))?;
        let ok = is_hex64(pending.get("stateHash"))
            && is_hex64(pending.get("bindingHash"))
            && is_https(pending.get("endpoint"))
            && is_https(pending.get("tokenEndpoint"))
            && is_finite_number(pending.get("expiresAt"))
            && truthy_prop(pending, "actor").map_err(|_| Error::Unexpected)?;
        valid = valid && ok;
    }
    if valid {
        Ok(())
    } else {
        Err(api("invalid_mcp_runtime_store", 400))
    }
}

struct ResolvedMethod {
    label: String,
    scope: String,
    fields: Vec<Field>,
}

fn resolve_method(provider: &str, source: &str, auth_method: Option<&J>) -> Result<ResolvedMethod> {
    let catalog = Catalog::builtin();
    let definition = catalog
        .provider(provider)
        .ok_or_else(|| api("unknown_provider", 404))?;
    let source_entry = definition
        .sources
        .iter()
        .find(|entry| entry.id == source)
        .ok_or_else(|| api("unsupported_connection_source", 400))?;
    let chosen = match auth_method {
        Some(value) if value.truthy() => value
            .as_str()
            .and_then(|id| source_entry.methods.iter().find(|method| method.id == id)),
        _ => source_entry.methods.first(),
    };
    if let Some(method) = chosen {
        return Ok(ResolvedMethod {
            label: method.label.clone(),
            scope: method.scope.clone(),
            fields: method.resolved_fields(definition),
        });
    }
    if definition.id == "convex"
        && source == "direct"
        && auth_method.and_then(J::as_str) == Some("direct")
    {
        return Ok(ResolvedMethod {
            label: "Self-hosted Convex (legacy) direct credential".to_owned(),
            scope: "self-hosted".to_owned(),
            fields: definition.fields.clone(),
        });
    }
    Err(api("unsupported_auth_method", 400))
}

fn validate_connection(connection: &J, cid: &str, provider: &str) -> Result<()> {
    let id_ok = connection
        .prop("id")
        .map_err(|_| Error::Unexpected)?
        .is_some_and(|value| value.strict_eq(&J::Str(cid.to_owned())));
    let provider_ok = connection
        .prop("provider")
        .map_err(|_| Error::Unexpected)?
        .is_some_and(|value| value.strict_eq(&J::Str(provider.to_owned())));
    let uid_ok = truthy_prop(connection, "uid")?;
    let revision_ok = connection
        .get("revision")
        .and_then(J::as_f64)
        .is_some_and(integer);
    let values_ok = match connection.get("values") {
        Some(values @ J::Obj(_)) => values
            .values()
            .map_err(|_| Error::Unexpected)?
            .iter()
            .all(|value| matches!(value, J::Str(_))),
        _ => false,
    };
    if !id_ok || !provider_ok || !uid_ok || !revision_ok || !values_ok {
        return Err(api("invalid_connection_store", 400));
    }
    let source = connection
        .get("source")
        .and_then(J::as_str)
        .unwrap_or_default();
    resolve_method(provider, source, connection.get("authMethod"))?;
    validate_runtime(connection)?;
    if truthy_prop(connection, "sharedFrom")? {
        let shared = connection.get("sharedFrom");
        let (user_ok, connection_ok) = match shared {
            Some(shared) => (
                truthy_prop(shared, "user")?,
                truthy_prop(shared, "connection")?,
            ),
            None => (false, false),
        };
        let provider_matches = match shared.and_then(|v| v.get("provider")) {
            Some(value) => value.strict_eq(&J::Str(provider.to_owned())),
            None => false,
        };
        let direct = connection.get("source").and_then(J::as_str) == Some("direct");
        let values_empty = connection
            .get("values")
            .map(|values| values.key_count())
            .transpose()
            .map_err(|_| Error::Unexpected)?
            .unwrap_or(0)
            == 0;
        if !user_ok || !connection_ok || !provider_matches || !direct || !values_empty {
            return Err(api("invalid_shared_connection", 400));
        }
    }
    if source != "direct" {
        let count = connection
            .get("values")
            .ok_or_else(|| api("invalid_connection_store", 400))?
            .key_count()
            .map_err(|_| Error::Unexpected)?;
        if count != 0 {
            return Err(api("external_secrets_forbidden", 400));
        }
    }
    Ok(())
}

fn validate(root: &mut J) -> Result<()> {
    let version_ok = root.get("version").and_then(J::as_f64) == Some(2.0);
    let instance_ok = root.get("instanceId").is_some_and(J::truthy);
    let users_ok = matches!(root.get("users"), Some(J::Obj(_)));
    let bindings_ok = matches!(root.get("bindings"), Some(J::Arr(_)));
    if !version_ok || !instance_ok || !users_ok || !bindings_ok {
        return Err(api("invalid_integration_store", 400));
    }
    let users = root
        .get("users")
        .ok_or_else(|| api("invalid_integration_store", 400))?
        .entries()
        .map_err(|_| Error::Unexpected)?;
    for (id, user) in users {
        identity(Some(&J::Str(id.clone())), "identity")?;
        let user_id_ok = user
            .prop("id")
            .map_err(|_| Error::Unexpected)?
            .is_some_and(|value| value.strict_eq(&J::Str(id.clone())));
        let connections_ok = user
            .prop("connections")
            .map_err(|_| Error::Unexpected)?
            .is_some_and(J::truthy);
        let defaults_ok = user
            .prop("defaults")
            .map_err(|_| Error::Unexpected)?
            .is_some_and(J::truthy);
        if !user_id_ok || !connections_ok || !defaults_ok {
            return Err(api("invalid_integration_store", 400));
        }
        let connections = user
            .prop("connections")
            .map_err(|_| Error::Unexpected)?
            .ok_or_else(|| api("invalid_integration_store", 400))?
            .entries()
            .map_err(|_| Error::Unexpected)?;
        for (provider, rows) in connections {
            identity(Some(&J::Str(provider.clone())), "identity")?;
            let rows = rows.entries().map_err(|_| Error::Unexpected)?;
            for (cid, connection) in rows {
                identity(Some(&J::Str(cid.clone())), "identity")?;
                validate_connection(&connection, &cid, &provider)?;
            }
        }
    }
    normalize_variables(root)?;
    Ok(())
}

fn legacy_method(provider: &str, values: &J) -> String {
    if provider == "composio" {
        return if truthy_prop(values, "orgApiKey").unwrap_or(false) {
            "organization".to_owned()
        } else {
            "project".to_owned()
        };
    }
    let canonical = if provider == "convex-cloud" {
        "convex"
    } else {
        provider
    };
    if canonical == "convex" {
        let declared = values.get("deploymentKind").and_then(J::as_str);
        let self_hosted = matches!(declared, Some("self-hosted"))
            || (declared != Some("cloud") && truthy_prop(values, "apiUrl").unwrap_or(false));
        if self_hosted {
            return "admin".to_owned();
        }
        return if truthy_prop(values, "deployKey").unwrap_or(false)
            || truthy_prop(values, "deploymentName").unwrap_or(false)
        {
            "deployment".to_owned()
        } else if truthy_prop(values, "teamToken").unwrap_or(false) {
            "team".to_owned()
        } else {
            "personal".to_owned()
        };
    }
    if provider == "doku" {
        return if truthy_prop(values, "paymentClientId").unwrap_or(false)
            || truthy_prop(values, "paymentSecretKey").unwrap_or(false)
        {
            "payment".to_owned()
        } else {
            "mcp".to_owned()
        };
    }
    "direct".to_owned()
}

fn legacy_methods(provider: &str, values: &J) -> Vec<String> {
    let mut methods = Vec::new();
    if provider == "composio" {
        if truthy_prop(values, "apiKey").unwrap_or(false) {
            methods.push("project".to_owned());
        }
        if truthy_prop(values, "orgApiKey").unwrap_or(false) {
            methods.push("organization".to_owned());
        }
    } else if provider == "convex" || provider == "convex-cloud" {
        if truthy_prop(values, "apiUrl").unwrap_or(false) {
            methods.push("admin".to_owned());
        }
        if truthy_prop(values, "teamToken").unwrap_or(false) {
            methods.push("team".to_owned());
        }
        if truthy_prop(values, "personalToken").unwrap_or(false) {
            methods.push("personal".to_owned());
        }
        if truthy_prop(values, "deployKey").unwrap_or(false)
            || truthy_prop(values, "deploymentName").unwrap_or(false)
        {
            methods.push("deployment".to_owned());
        }
    } else if provider == "doku" {
        if truthy_prop(values, "paymentClientId").unwrap_or(false)
            || truthy_prop(values, "paymentSecretKey").unwrap_or(false)
        {
            methods.push("payment".to_owned());
        }
        if truthy_prop(values, "mcpClientId").unwrap_or(false)
            || truthy_prop(values, "mcpApiKey").unwrap_or(false)
        {
            methods.push("mcp".to_owned());
        }
    } else {
        methods.push("direct".to_owned());
    }
    if methods.is_empty() {
        methods.push(legacy_method(provider, values));
    }
    methods
}

fn legacy_projection(raw: &J) -> Result<J> {
    let providers = match raw.get("providers") {
        None => return Ok(empty_state()),
        Some(J::Obj(_)) => raw.get("providers").unwrap(),
        Some(_) => return Err(api("invalid_legacy_store", 400)),
    };
    let mut connections = Vec::new();
    let mut defaults = Vec::new();
    for (provider, values) in providers.entries().map_err(|_| Error::Unexpected)? {
        let values_ok = matches!(&values, J::Obj(_))
            && values
                .values()
                .map_err(|_| Error::Unexpected)?
                .iter()
                .all(|value| matches!(value, J::Str(_)));
        if !is_infra_provider(&provider) || !values_ok {
            return Err(api("legacy_migration_requires_review", 400));
        }
        let selected = legacy_method(&provider, &values);
        let methods = legacy_methods(&provider, &values);
        let mut rows = Vec::new();
        for method in &methods {
            let resolved = resolve_method(&provider, "direct", Some(&J::Str(method.clone())))?;
            let id = if methods.len() == 1 {
                "default".to_owned()
            } else {
                method.clone()
            };
            let label = if methods.len() == 1 {
                "Existing connection".to_owned()
            } else {
                resolved.label.clone()
            };
            let mut stored_values = Vec::new();
            for field in &resolved.fields {
                if let Some(value) = values.get(&field.key) {
                    stored_values.push((field.key.clone(), value.clone()));
                }
            }
            let connection = J::obj(vec![
                ("id", J::str(id.clone())),
                ("uid", J::str(format!("legacy:{provider}:{method}"))),
                ("label", J::str(label)),
                ("provider", J::str(provider.clone())),
                ("source", J::str("direct")),
                ("authMethod", J::str(method.clone())),
                ("scope", J::str(resolved.scope)),
                ("revision", J::num(1.0)),
                ("values", J::Obj(stored_values)),
                ("createdAt", J::num(0.0)),
                ("updatedAt", J::num(0.0)),
            ]);
            if method == &selected {
                defaults.push((provider.clone(), J::str(id.clone())));
            }
            rows.push((id, connection));
        }
        connections.push((provider, J::Obj(rows)));
    }
    let profile = J::obj(vec![
        ("id", J::str("legacy")),
        ("uid", J::str("legacy")),
        ("label", J::str("Existing MSO credentials")),
        ("defaults", J::Obj(defaults)),
        ("connections", J::Obj(connections)),
    ]);
    Ok(J::obj(vec![
        ("version", J::num(2.0)),
        ("instanceId", J::str(EMPTY_INSTANCE)),
        ("defaultUser", J::str("legacy")),
        ("users", J::Obj(vec![("legacy".to_owned(), profile)])),
        ("bindings", J::Arr(Vec::new())),
    ]))
}

fn valid_variable_key(key: &str) -> bool {
    let bytes = key.as_bytes();
    matches!(bytes.first(), Some(b'A'..=b'Z'))
        && bytes.len() <= 64
        && bytes[1..]
            .iter()
            .all(|b| matches!(b, b'A'..=b'Z' | b'0'..=b'9' | b'_'))
}

fn normalize_variables(root: &mut J) -> Result<()> {
    if root.get("variables").is_none() {
        root.set("variables", J::Obj(Vec::new()));
        let users = root
            .get("users")
            .and_then(J::as_obj)
            .ok_or(Error::Unexpected)?;
        let mut owners = Vec::new();
        for (user, profile) in users {
            let connections = profile.get("connections");
            let has_jev = connections
                .and_then(|value| value.get("mcp"))
                .and_then(|value| value.get("jev"))
                .is_some_and(J::truthy);
            if has_jev {
                owners.push(user.clone());
            }
        }
        let default_user = root.get("defaultUser");
        let chosen = match default_user {
            Some(value) if value.truthy() => match value.as_str() {
                Some(name) if owners.iter().any(|owner| owner == name) => Some(name.to_owned()),
                _ if owners.len() == 1 => Some(owners[0].clone()),
                _ => None,
            },
            _ => (owners.len() == 1).then(|| owners[0].clone()),
        };
        if let Some(user) = chosen {
            if let Some(variables) = root.get_mut("variables") {
                variables.set(
                    "JEV",
                    J::obj(vec![
                        ("provider", J::str("mcp")),
                        ("user", J::str(user)),
                        ("connection", J::str("jev")),
                    ]),
                );
            }
        }
    }
    let variables = match root.get("variables") {
        Some(value) if matches!(value, J::Obj(_)) => value.clone(),
        _ => return Err(api("invalid_variables", 400)),
    };
    for (key, reference) in variables.entries().map_err(|_| Error::Unexpected)? {
        if !valid_variable_key(&key) {
            return Err(api("invalid_variable_key", 400));
        }
        let keys: Vec<String> = match &reference {
            J::Obj(entries) => entries.iter().map(|(key, _)| key.clone()).collect(),
            _ => return Err(api("invalid_variable_reference", 400)),
        };
        let mut sorted = keys.clone();
        sorted.sort();
        if sorted.len() != 3
            || sorted[0] != "connection"
            || sorted[1] != "provider"
            || sorted[2] != "user"
        {
            return Err(api("invalid_variable_reference", 400));
        }
        let provider = identity(reference.get("provider"), "identity")?;
        let user = identity(reference.get("user"), "identity")?;
        let connection = identity(reference.get("connection"), "identity")?;
        let snapshot = State { root: root.clone() };
        select_connection(
            &snapshot,
            &provider,
            Selection {
                user: Some(&user),
                connection: Some(&connection),
            },
        )?;
    }
    Ok(())
}

pub(crate) struct Selection<'a> {
    pub user: Option<&'a str>,
    pub connection: Option<&'a str>,
}

pub(crate) struct Selected {
    pub user: String,
    pub connection: J,
    pub reason: &'static str,
}

fn users_of(state: &State) -> Result<&J> {
    state.root.get("users").ok_or(Error::Unexpected)
}

fn user_profile(state: &State, user: &str) -> Result<J> {
    users_of(state)?
        .entries()
        .map_err(|_| Error::Unexpected)?
        .into_iter()
        .find(|(id, _)| id == user)
        .map(|(_, value)| value)
        .ok_or_else(|| api("user_not_found", 404))
}

pub(crate) fn resolve_user(state: &State, selection_user: Option<&str>) -> Result<String> {
    let name = match selection_user {
        Some(user) => Some(J::Str(user.to_owned())),
        None => state
            .root
            .get("defaultUser")
            .filter(|value| value.truthy())
            .cloned(),
    };
    let Some(name) = name else {
        return Err(api("user_required", 409));
    };
    let user = identity(Some(&name), "user")?;
    let exists = users_of(state)?
        .entries()
        .map_err(|_| Error::Unexpected)?
        .into_iter()
        .any(|(id, _)| id == user);
    if !exists {
        return Err(api("user_not_found", 404));
    }
    Ok(user)
}

fn default_id(state: &State, user: &str, provider: &str) -> Result<Option<J>> {
    let profile = user_profile(state, user)?;
    let defaults = match profile.get("defaults") {
        Some(value) => value,
        None => return Ok(None),
    };
    let value = defaults.prop(provider).map_err(|_| Error::Unexpected)?;
    Ok(value.cloned())
}

pub(crate) fn select_connection(
    state: &State,
    provider: &str,
    selection: Selection,
) -> Result<Selected> {
    let provider = identity(Some(&J::Str(provider.to_owned())), "provider")?;
    let user = resolve_user(state, selection.user)?;
    let profile = user_profile(state, &user)?;
    let rows_value = profile
        .get("connections")
        .and_then(|connections| connections.get(&provider));
    let empty = J::Obj(Vec::new());
    let rows = rows_value.unwrap_or(&empty);
    let defaults = default_id(state, &user, &provider)?;
    let mapped: Option<J> = None;
    let requested = match selection.connection {
        Some(connection) => Some(J::Str(connection.to_owned())),
        None => match &mapped {
            Some(value) if !matches!(value, J::Null) => Some(value.clone()),
            _ => defaults.clone(),
        },
    };
    let id_value: Option<J> = match requested {
        None | Some(J::Null) => {
            let entries = rows.entries().map_err(|_| Error::Unexpected)?;
            if entries.len() == 1 {
                Some(J::Str(entries[0].0.clone()))
            } else {
                None
            }
        }
        Some(value) => Some(value),
    };
    let missing_id = |rows: &J| {
        let count = rows.key_count().unwrap_or(0);
        if count > 0 {
            api("connection_ambiguous", 409)
        } else {
            api("connection_not_found", 404)
        }
    };
    let Some(id_value) = id_value else {
        return Err(missing_id(rows));
    };
    if !id_value.truthy() {
        return Err(missing_id(rows));
    }
    let id = identity(Some(&id_value), "connection")?;
    let entries = rows.entries().map_err(|_| Error::Unexpected)?;
    let connection = entries
        .into_iter()
        .find(|(key, _)| key == &id)
        .map(|(_, value)| value);
    let Some(connection) = connection else {
        return Err(api("connection_not_found", 404));
    };
    let reason = match selection.connection {
        Some(value) if !value.is_empty() => "explicit",
        _ if mapped.is_some() => "folder",
        _ => {
            if defaults.as_ref().is_some_and(J::truthy) {
                "default"
            } else {
                "only-connection"
            }
        }
    };
    Ok(Selected {
        user,
        connection,
        reason,
    })
}

fn property_key(value: &J) -> Option<String> {
    match value {
        J::Str(text) => Some(text.clone()),
        J::Num(number) => Some(if number.fract() == 0.0 {
            format!("{}", *number as i64)
        } else {
            number.to_string()
        }),
        J::Bool(value) => Some(value.to_string()),
        J::Null => Some("null".to_owned()),
        _ => None,
    }
}

pub(crate) fn resolve_shared(state: &State, user: &str, connection: &J) -> Result<(String, J)> {
    let mut owner = user.to_owned();
    let mut current = connection.clone();
    let mut seen: HashSet<String> = HashSet::new();
    let mut depth = 0usize;
    loop {
        let shared = current.get("sharedFrom").filter(|value| value.truthy());
        let Some(shared) = shared else {
            break;
        };
        if depth >= 8 {
            return Err(api("shared_reference_depth", 409));
        }
        let provider = current
            .get("provider")
            .and_then(property_key)
            .unwrap_or_default();
        let id = current.get("id").and_then(property_key).unwrap_or_default();
        let key = format!("{owner}:{provider}:{id}");
        let provider_matches = match shared.get("provider") {
            Some(value) => value.strict_eq(&J::Str(provider.clone())),
            None => false,
        };
        if seen.contains(&key) || !provider_matches {
            return Err(api("invalid_shared_reference", 409));
        }
        seen.insert(key);
        let ref_user = shared.get("user").and_then(property_key);
        let ref_provider = shared.get("provider").and_then(property_key);
        let ref_connection = shared.get("connection").and_then(property_key);
        let next = match (ref_user, ref_provider, ref_connection) {
            (Some(ref_user), Some(ref_provider), Some(ref_connection)) => {
                let profile = users_of(state)?
                    .entries()
                    .map_err(|_| Error::Unexpected)?
                    .into_iter()
                    .find(|(id, _)| id == &ref_user)
                    .map(|(_, value)| value);
                profile
                    .and_then(|profile| profile.get("connections").cloned())
                    .and_then(|connections| connections.get(&ref_provider).cloned())
                    .and_then(|rows| {
                        rows.entries()
                            .ok()?
                            .into_iter()
                            .find(|(id, _)| id == &ref_connection)
                            .map(|(_, value)| value)
                    })
            }
            _ => None,
        };
        let Some(next) = next else {
            return Err(api("shared_backing_not_found", 409));
        };
        if !next.truthy() {
            return Err(api("shared_backing_not_found", 409));
        }
        if next.get("source").and_then(J::as_str) != Some("direct") {
            return Err(api("invalid_shared_reference", 409));
        }
        owner = shared
            .get("user")
            .and_then(property_key)
            .unwrap_or_default();
        current = next;
        depth += 1;
    }
    Ok((owner, current))
}

fn field_json(field: &Field, stored: bool) -> J {
    let mut entries = vec![
        ("key".to_owned(), J::str(field.key.clone())),
        ("label".to_owned(), J::str(field.label.clone())),
        ("secret".to_owned(), J::Bool(field.secret)),
        ("required".to_owned(), J::Bool(field.required)),
    ];
    if let Some(placeholder) = &field.placeholder {
        entries.push(("placeholder".to_owned(), J::str(placeholder.clone())));
    }
    entries.push(("description".to_owned(), J::str(field.description.clone())));
    if !field.links.is_empty() {
        entries.push((
            "links".to_owned(),
            J::Arr(
                field
                    .links
                    .iter()
                    .map(|link| {
                        J::obj(vec![
                            ("label", J::str(link.label.clone())),
                            ("url", J::str(link.url.clone())),
                        ])
                    })
                    .collect(),
            ),
        ));
    }
    entries.push(("stored".to_owned(), J::Bool(stored)));
    J::Obj(entries)
}

fn is_default(state: &State, user: &str, provider: &str, connection: &J) -> Result<bool> {
    let default = default_id(state, user, provider)?;
    let id = connection.get("id").cloned();
    Ok(match (default, id) {
        (Some(default), Some(id)) => default.strict_eq(&id),
        _ => false,
    })
}

fn state_value(connection: &J, source: &str, missing: &[String]) -> Result<Option<J>> {
    if source == "direct" {
        if !missing.is_empty() {
            return Ok(Some(J::str("incomplete")));
        }
        let last_check = connection.get("lastCheck").filter(|value| value.truthy());
        if let Some(last_check) = last_check {
            let revision = last_check.get("revision");
            let current = connection.get("revision");
            if revision
                .zip(current)
                .is_some_and(|(revision, current)| revision.strict_eq(current))
            {
                return Ok(last_check.get("result").cloned());
            }
            return Ok(Some(J::str("configured")));
        }
        if connection.get("verifiedAt").is_some_and(J::truthy) {
            Ok(Some(J::str("verified")))
        } else {
            Ok(Some(J::str("configured")))
        }
    } else {
        let external = connection.get("external").filter(|value| value.truthy());
        let status = match external {
            Some(external) => external.get("status"),
            None => None,
        };
        Ok(Some(match status {
            Some(J::Null) | None => J::str("authorization-required"),
            Some(value) => value.clone(),
        }))
    }
}

fn summary_json(state: &State, user: &str, connection: &J) -> Result<J> {
    let (_, backing) = resolve_shared(state, user, connection)?;
    let values = backing.get("values").ok_or(Error::Unexpected)?;
    let provider = connection
        .get("provider")
        .and_then(J::as_str)
        .ok_or(Error::Unexpected)?;
    let source = connection
        .get("source")
        .and_then(J::as_str)
        .unwrap_or_default();
    let resolved = resolve_method(provider, source, connection.get("authMethod"))?;
    let missing: Vec<String> = resolved
        .fields
        .iter()
        .filter(|field| field.required && !values.get(&field.key).is_some_and(J::truthy))
        .map(|field| field.key.clone())
        .collect();
    let fields = resolved
        .fields
        .iter()
        .map(|field| field_json(field, values.get(&field.key).is_some_and(J::truthy)))
        .collect();
    let mut entries: Vec<(String, J)> = Vec::new();
    entries.push(("user".to_owned(), J::str(user)));
    if let Some(id) = connection.get("id") {
        entries.push(("id".to_owned(), id.clone()));
    }
    if let Some(label) = connection.get("label") {
        entries.push(("label".to_owned(), label.clone()));
    }
    if let Some(provider) = connection.get("provider") {
        entries.push(("provider".to_owned(), provider.clone()));
    }
    if let Some(source) = connection.get("source") {
        entries.push(("source".to_owned(), source.clone()));
    }
    if let Some(auth_method) = connection.get("authMethod") {
        entries.push(("authMethod".to_owned(), auth_method.clone()));
    }
    if let Some(scope) = connection.get("scope") {
        entries.push(("scope".to_owned(), scope.clone()));
    }
    if let Some(revision) = connection.get("revision") {
        entries.push(("revision".to_owned(), revision.clone()));
    }
    entries.push((
        "isDefault".to_owned(),
        J::Bool(is_default(state, user, provider, connection)?),
    ));
    entries.push((
        "missing".to_owned(),
        J::Arr(missing.iter().cloned().map(J::Str).collect()),
    ));
    entries.push(("fields".to_owned(), J::Arr(fields)));
    if let Some(value) = state_value(connection, source, &missing)? {
        entries.push(("state".to_owned(), value));
    }
    entries.push((
        "verifiedAt".to_owned(),
        connection
            .get("verifiedAt")
            .filter(|value| !matches!(value, J::Null))
            .cloned()
            .unwrap_or(J::Null),
    ));
    let last_check = match connection.get("lastCheck") {
        Some(value) if value.truthy() => {
            let revision = value.get("revision");
            let current = connection.get("revision");
            if revision
                .zip(current)
                .is_some_and(|(revision, current)| revision.strict_eq(current))
            {
                value.clone()
            } else {
                J::Null
            }
        }
        _ => J::Null,
    };
    entries.push(("lastCheck".to_owned(), last_check));
    entries.push((
        "sharedFrom".to_owned(),
        connection
            .get("sharedFrom")
            .filter(|value| !matches!(value, J::Null))
            .cloned()
            .unwrap_or(J::Null),
    ));
    entries.push((
        "external".to_owned(),
        connection
            .get("external")
            .filter(|value| !matches!(value, J::Null))
            .cloned()
            .unwrap_or(J::Null),
    ));
    Ok(J::Obj(entries))
}

pub(crate) struct Profile {
    pub id: String,
    pub label: Option<J>,
}

pub(crate) fn profiles(state: &State) -> Result<Vec<Profile>> {
    let users = users_of(state)?.entries().map_err(|_| Error::Unexpected)?;
    Ok(users
        .into_iter()
        .map(|(_, user)| Profile {
            id: user.get_str("id").unwrap_or_default().to_owned(),
            label: user.get("label").cloned(),
        })
        .collect())
}

pub(crate) fn summaries_for_user(state: &State, user: &str) -> Result<Vec<J>> {
    let resolved = resolve_user(state, Some(user))?;
    let profile = user_profile(state, &resolved)?;
    let connections = profile.get("connections").ok_or(Error::Unexpected)?;
    let mut rows = Vec::new();
    for provider_rows in connections.values().map_err(|_| Error::Unexpected)? {
        for connection in provider_rows.values().map_err(|_| Error::Unexpected)? {
            rows.push(summary_json(state, &resolved, &connection)?);
        }
    }
    Ok(rows)
}

pub(crate) fn resolve_integration(
    state: &State,
    provider: &str,
    user: &str,
    connection: &str,
) -> Result<J> {
    let selected = select_connection(
        state,
        provider,
        Selection {
            user: Some(user),
            connection: Some(connection),
        },
    )?;
    let mut summary = summary_json(state, &selected.user, &selected.connection)?;
    summary.set("resolution", J::str(selected.reason));
    let source = selected
        .connection
        .get("source")
        .and_then(J::as_str)
        .unwrap_or_default();
    let execution = if source == "direct" {
        J::obj(vec![("route", J::str("native-direct"))])
    } else if source == "composio" {
        let external = selected.connection.get("external");
        let field = |key: &str| {
            external
                .and_then(|value| value.get(key))
                .filter(|value| !matches!(value, J::Null))
                .cloned()
                .unwrap_or(J::Null)
        };
        J::obj(vec![
            ("route", J::str("composio")),
            ("connectedAccountId", field("connectedAccountId")),
            ("toolkit", field("toolkit")),
        ])
    } else {
        let endpoint = match provider {
            "cloudflare" => J::str("https://mcp.cloudflare.com/mcp"),
            "vercel" => J::str("https://mcp.vercel.com"),
            "github" => J::str("https://api.githubcopilot.com/mcp/"),
            "supabase" => J::str("https://mcp.supabase.com/mcp"),
            _ => J::Null,
        };
        J::obj(vec![
            ("route", J::str("provider-mcp")),
            ("endpoint", endpoint),
            ("authorization", J::str("provider-client-owned")),
        ])
    };
    summary.set("execution", execution);
    Ok(summary)
}

pub(crate) fn composio_key_kind(values: &J) -> J {
    let connect = |key: &str| {
        values
            .get(key)
            .and_then(J::as_str)
            .map(|text| js_trim(text).starts_with("ck_"))
            .unwrap_or(false)
    };
    if connect("orgApiKey") || connect("apiKey") {
        return J::str("connect");
    }
    if values
        .get("orgApiKey")
        .and_then(J::as_str)
        .is_some_and(|text| !js_trim(text).is_empty())
    {
        return J::str("organization");
    }
    match values.get("apiKey").and_then(J::as_str) {
        None => J::Null,
        Some(key) => {
            let key = js_trim(key);
            if key.is_empty() {
                J::Null
            } else if key.starts_with("uak_") {
                J::str("user")
            } else {
                J::str("project")
            }
        }
    }
}

pub(crate) fn values_of(connection: &J) -> Result<J> {
    connection.get("values").cloned().ok_or(Error::Unexpected)
}

pub(crate) fn source_of(connection: &J) -> &str {
    connection
        .get("source")
        .and_then(J::as_str)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identities_match_the_typescript_pattern() {
        assert_eq!(identity(Some(&J::str("user-1")), "user").unwrap(), "user-1");
        for bad in [
            "",
            "__proto__",
            "constructor",
            "-bad",
            "a/b",
            &"a".repeat(65),
        ] {
            assert_eq!(
                identity(Some(&J::str(bad)), "user").unwrap_err(),
                api("invalid_user", 400)
            );
        }
        assert_eq!(
            identity(Some(&J::Null), "connection").unwrap_err(),
            api("invalid_connection", 400)
        );
    }

    #[test]
    fn key_kind_never_returns_the_key() {
        let kind = |value: &str| composio_key_kind(&J::obj(vec![("apiKey", J::str(value))]));
        assert_eq!(kind("ck_consumer"), J::str("connect"));
        assert_eq!(kind("uak_user"), J::str("user"));
        assert_eq!(kind("ak_project"), J::str("project"));
        assert_eq!(kind("   "), J::Null);
    }

    #[test]
    fn empty_state_is_a_version_two_store() {
        let state = State {
            root: empty_state(),
        };
        assert_eq!(
            resolve_user(&state, Some("fixture")).unwrap_err(),
            api("user_not_found", 404)
        );
        assert_eq!(
            resolve_user(&state, None).unwrap_err(),
            api("user_required", 409)
        );
    }
}
