//! Owner settings share one session decision and registry snapshot. They
//! differ on exact cockpit origins, framing and the public schema.
mod registry;
#[cfg(test)]
mod tests;

use crate::{catalog::Manifest, devices, discovery, reads::error, sys::BunOrigin};
use axum::{
    extract::State,
    http::{header, HeaderMap, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
    Json,
};
use mso_session::{Access, Role, SessionSource};
use mso_shell_core::ownership::{SHELL_APPS, WORKFLOW_EMBEDS};
use registry::{App, Registry};
use reqwest::Url;
use serde::Serialize;
use std::{env, sync::Arc};

const SANDBOX: &str = "allow-scripts allow-same-origin allow-forms";

#[derive(Clone, Copy)]
enum View {
    Shell,
    Workflow,
}
impl View {
    fn marker(self) -> &'static str {
        match self {
            Self::Shell => "shell_apps",
            Self::Workflow => "workflow_embeds",
        }
    }
}

pub(super) async fn read(
    State((sessions, _)): State<(Arc<SessionSource>, BunOrigin)>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method == Method::POST {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let view = match uri.path().strip_suffix('/').unwrap_or(uri.path()) {
        SHELL_APPS => View::Shell,
        WORKFLOW_EMBEDS => View::Workflow,
        _ => return crate::routes::not_ported(uri).await.into_response(),
    };
    let marker = view.marker();
    // scripts/server.mjs rejects absolute targets and TRACE before auth.
    if uri.scheme().is_some() || method == Method::TRACE {
        let status = if uri.scheme().is_some() {
            StatusCode::BAD_REQUEST
        } else {
            StatusCode::METHOD_NOT_ALLOWED
        };
        return discovery::secured(
            marker,
            (
                status,
                [
                    (header::CACHE_CONTROL, "no-store"),
                    (header::CONNECTION, "close"),
                ],
            )
                .into_response(),
        );
    }
    if let Err(r) = discovery::edge(&headers, marker) {
        return r;
    }
    if !matches!(method, Method::GET | Method::HEAD) {
        return discovery::secured(marker, devices::rejected(method, headers));
    }
    let result = tokio::task::spawn_blocking(move || {
        let listener = discovery::listener(&headers);
        let response = match devices::access(&sessions, headers)? {
            Access::Anonymous => error(StatusCode::UNAUTHORIZED, "unauthorized"),
            Access::SignedIn(Role::Owner) => match Registry::read().and_then(|store| {
                let cockpit = origins(listener);
                project(
                    &store,
                    view,
                    &cockpit,
                    env::var("N8N_PUBLIC_URL").ok().as_deref(),
                )
            }) {
                Ok(response) => response,
                Err(()) => error(
                    StatusCode::SERVICE_UNAVAILABLE,
                    "surface_registry_unavailable",
                ),
            },
            Access::SignedIn(_) => error(StatusCode::FORBIDDEN, "owner_required"),
        };
        Some(([(header::CACHE_CONTROL, "no-store, private")], response).into_response())
    })
    .await;
    match result {
        Ok(Some(response)) => discovery::secured(marker, response),
        _ => StatusCode::BAD_GATEWAY.into_response(),
    }
}

fn origins(listener: String) -> Vec<Url> {
    [
        Some(listener),
        env::var("OS_PUBLIC_ORIGIN").ok(),
        env::var("OS_MCP_UI_ORIGIN").ok(),
    ]
    .into_iter()
    .flatten()
    .filter_map(|s| Url::parse(&s).ok())
    .filter_map(|u| Url::parse(&u.origin().ascii_serialization()).ok())
    .collect()
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Settings<'a, T> {
    #[serde(skip_serializing_if = "Option::is_none")]
    schema_version: Option<u8>,
    revision: &'a str,
    configurable: bool,
    apps: Vec<T>,
}

fn project(
    store: &Registry,
    view: View,
    cockpit: &[Url],
    n8n: Option<&str>,
) -> Result<Response, ()> {
    let mut apps = store.apps();
    match view {
        View::Shell => {
            let apps = apps
                .iter()
                .filter(|a| a.shell)
                .map(|a| {
                    // The first *raw* matching record supplies the manifest, even
                    // when a later record was the first admitted surface.
                    let manifest = store
                        .entries
                        .iter()
                        .find(|v| v["id"] == a.id)
                        .and_then(|v| Manifest::stored(&v["manifest"]));
                    shell(a, cockpit, manifest)
                })
                .collect::<Result<_, _>>()?;
            Ok(Json(Settings {
                schema_version: Some(1),
                revision: &store.revision,
                configurable: store.configurable,
                apps,
            })
            .into_response())
        }
        View::Workflow => {
            if !apps
                .iter()
                .any(|a| a.id == "n8n" || a.title.eq_ignore_ascii_case("n8n"))
            {
                apps.extend(n8n.and_then(App::n8n));
            }
            let apps = apps
                .iter()
                .filter(|a| a.workflow)
                .map(|a| workflow(a, cockpit))
                .collect::<Result<_, _>>()?;
            Ok(Json(Settings {
                schema_version: None,
                revision: &store.revision,
                configurable: store.configurable,
                apps,
            })
            .into_response())
        }
    }
}

#[derive(PartialEq, Debug)]
enum Scope {
    Own,
    SharedCookie,
    Separate,
}
fn scope(app: &Url, cockpit: &[Url]) -> Scope {
    fn host(url: &Url) -> Option<&str> {
        url.host_str().map(|h| h.strip_suffix('.').unwrap_or(h))
    }
    if cockpit.iter().any(|c| c.origin() == app.origin()) {
        Scope::Own
    } else if cockpit.iter().any(|c| host(c) == host(app)) {
        Scope::SharedCookie
    } else {
        Scope::Separate
    }
}

#[derive(Serialize)]
struct Definition<'a> {
    id: &'a str,
    title: &'a str,
    description: &'a str,
    url: String,
    mode: &'static str,
}
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Shell<'a> {
    id: &'a str,
    title: &'a str,
    description: &'a str,
    origin: String,
    sandbox: &'static str,
    definition: Definition<'a>,
    #[serde(skip_serializing_if = "Option::is_none")]
    mso_session: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    renderer: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    blocked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    manifest: Option<Manifest>,
}

fn shell<'a>(app: &'a App, cockpit: &[Url], manifest: Option<Manifest>) -> Result<Shell<'a>, ()> {
    let blocked = scope(&app.origin, cockpit) != Scope::Separate;
    let insecure = app.origin.scheme() != "https";
    let reason = if blocked {
        Some("This address shares MSO's session cookie scope. Use a separate host address.")
    } else if insecure {
        Some("HTTP apps open separately. Use an HTTPS address to embed this app.")
    } else {
        None
    };
    let url = app.origin.join(&app.start).map_err(|_| ())?.to_string();
    Ok(Shell {
        id: &app.id,
        title: &app.title,
        description: &app.description,
        origin: app.origin.origin().ascii_serialization(),
        sandbox: SANDBOX,
        definition: Definition {
            id: &app.id,
            title: &app.title,
            description: &app.description,
            url: url.clone(),
            mode: if app.renderer == "iframe" {
                "embed"
            } else {
                "tab"
            },
        },
        mso_session: app.session.then_some(true),
        url: (!blocked).then_some(url),
        renderer: if blocked || insecure {
            "remote"
        } else {
            &app.renderer
        },
        blocked: blocked.then_some(true),
        reason,
        manifest,
    })
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Workflow<'a> {
    id: &'a str,
    title: &'a str,
    description: &'a str,
    origin: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    url: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    login_url: Option<String>,
    renderer: &'a str,
    sandbox: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    blocked: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    reason: Option<&'a str>,
}

fn workflow<'a>(app: &'a App, cockpit: &[Url]) -> Result<Workflow<'a>, ()> {
    let scope = scope(&app.origin, cockpit);
    let blocked = scope == Scope::SharedCookie;
    let reason = match scope {
        Scope::Own => Some("Open the cockpit in a separate tab."),
        Scope::SharedCookie => Some(concat!(
            "Blocked: this editor would receive the MSO session cookie. ",
            "Use an origin outside the cockpit cookie scope."
        )),
        Scope::Separate => app.reason.as_deref(),
    };
    let link = |path: &str| app.origin.join(path).map(|u| u.to_string()).map_err(|_| ());
    Ok(Workflow {
        id: &app.id,
        title: &app.title,
        description: &app.description,
        origin: app.origin.origin().ascii_serialization(),
        url: if blocked {
            None
        } else {
            Some(link(&app.start)?)
        },
        login_url: if blocked {
            None
        } else {
            app.login.as_deref().map(link).transpose()?
        },
        renderer: if scope == Scope::Separate {
            &app.renderer
        } else {
            "remote"
        },
        sandbox: app.sandbox.as_deref().unwrap_or(SANDBOX),
        blocked: blocked.then_some(true),
        reason,
    })
}
