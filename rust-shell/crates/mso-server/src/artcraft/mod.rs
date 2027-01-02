//! ArtCraft read group: catalog, job list, job item and preview artifacts.
mod auth;
mod manifest;
mod memory;
mod paths;
mod state;

use std::sync::Arc;

use axum::{
    body::{Body, Bytes},
    extract::State,
    http::{header, HeaderMap, HeaderValue, Method, StatusCode, Uri},
    response::{IntoResponse, Response},
};
use mso_session::SessionSource;
use tokio::io::AsyncReadExt;

use crate::{
    ordered_json::{self, Json},
    sys::BunOrigin,
};
use auth::AuthDecision;
use paths::PathError;
use state::{JobLookup, ListJobsError, Parsed, PreviewFailure, PreviewResolution};

const MARKER: &str = "artcraft";
const BODY_LIMIT: usize = 1024 * 1024;

type RouteState = (Arc<SessionSource>, BunOrigin);

fn body_too_large() -> Response {
    Response::builder()
        .status(StatusCode::PAYLOAD_TOO_LARGE)
        .header(header::CONNECTION, "close")
        .header(header::CACHE_CONTROL, "no-store")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("strict-transport-security", "max-age=31536000")
        .header(
            "permissions-policy",
            "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), hid=(), clipboard-write=(self)",
        )
        .header("x-robots-tag", "noindex, nofollow, noarchive")
        .body(Body::empty())
        .unwrap_or_else(|_| StatusCode::PAYLOAD_TOO_LARGE.into_response())
}

async fn read_mutation_body(
    method: &Method,
    headers: &HeaderMap,
    body: Body,
) -> Result<Bytes, Response> {
    if let Some(length) = headers
        .get(header::CONTENT_LENGTH)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.parse::<u64>().ok())
    {
        if length > BODY_LIMIT as u64 {
            return Err(body_too_large());
        }
    }
    if method == Method::POST || method == Method::DELETE {
        return axum::body::to_bytes(body, BODY_LIMIT)
            .await
            .map_err(|_| body_too_large());
    }
    Ok(Bytes::new())
}

fn base_response(status: StatusCode, body: Vec<u8>, content_type: &str) -> Response {
    let mut response = Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, content_type)
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::INTERNAL_SERVER_ERROR.into_response());
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn native_json(status: StatusCode, body: Vec<u8>) -> Response {
    let mut response = base_response(status, body, "application/json");
    response
        .headers_mut()
        .insert("x-mso-native-handler", HeaderValue::from_static(MARKER));
    response
}

fn json_body(value: &Json) -> Vec<u8> {
    ordered_json::to_bytes(value)
}

fn error_body(code: &str) -> Vec<u8> {
    json_body(&Json::object(vec![("error", Json::string(code))]))
}

fn native_error(status: StatusCode, code: &str) -> Response {
    native_json(status, error_body(code))
}

fn unauthorized() -> Response {
    native_error(StatusCode::UNAUTHORIZED, "unauthorized")
}

fn internal_error() -> Response {
    native_error(StatusCode::INTERNAL_SERVER_ERROR, "Internal Server Error")
}

fn path_error(error: &PathError) -> Response {
    native_json(
        StatusCode::BAD_REQUEST,
        json_body(&Json::object(vec![("error", Json::string(&error.message))])),
    )
}

fn reject_method(method: Method, headers: HeaderMap, allow: &'static str) -> Response {
    let mut response = crate::read_only_rejection(method, headers);
    if response.status() == StatusCode::METHOD_NOT_ALLOWED {
        response
            .headers_mut()
            .insert(header::ALLOW, HeaderValue::from_static(allow));
    }
    response
        .headers_mut()
        .insert("x-mso-native-handler", HeaderValue::from_static(MARKER));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

fn csrf_rejection(method: &Method, headers: &HeaderMap) -> Option<Response> {
    let response = crate::read_only_rejection(method.clone(), headers.clone());
    if response.status() != StatusCode::FORBIDDEN {
        return None;
    }
    let mut response = response;
    response
        .headers_mut()
        .insert("x-mso-native-handler", HeaderValue::from_static(MARKER));
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    Some(response)
}

fn target(uri: &Uri) -> String {
    uri.path_and_query()
        .map(|value| value.as_str().to_owned())
        .unwrap_or_else(|| "/".to_owned())
}

async fn forward(
    bun: BunOrigin,
    method: &Method,
    target: String,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    // The ArtCraft catalog and job-list paths are intentionally absent from the
    // cockpit proxy allowlist. Relay only the fixed read/write shapes below to a
    // loopback Bun process and fail closed when it is not reachable.
    const MAX_UPSTREAM_BYTES: usize = 4 * 1024 * 1024;
    let Some(origin) = bun.filter(|value| value.is_loopback()) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let path = target.split('?').next().unwrap_or("");
    let allowed = matches!(
        path,
        "/api/v1/artcraft"
            | "/api/v1/artcraft/"
            | "/api/v1/artcraft/jobs"
            | "/api/v1/artcraft/jobs/"
    ) || raw_job_id(path).is_some();
    if !allowed || !target.starts_with('/') || target.contains(['\r', '\n']) {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    let Ok(url) = reqwest::Url::parse(&format!("{}{target}", origin.as_origin_string())) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if url.path() != path {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(std::time::Duration::from_secs(10))
        .build()
    else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let request_method =
        reqwest::Method::from_bytes(method.as_str().as_bytes()).unwrap_or(reqwest::Method::GET);
    let mut request = client.request(request_method, url);
    for key in [
        header::HOST,
        header::COOKIE,
        header::ACCEPT,
        header::CONTENT_TYPE,
        header::ORIGIN,
        "sec-fetch-site".parse::<header::HeaderName>().unwrap(),
        "x-forwarded-host".parse::<header::HeaderName>().unwrap(),
        "x-forwarded-proto".parse::<header::HeaderName>().unwrap(),
    ] {
        for value in headers.get_all(&key) {
            request = request.header(&key, value);
        }
    }
    if !body.is_empty() {
        request = request.body(body.to_vec());
    }
    let Ok(mut upstream) = request.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut response = Response::builder().status(status);
    for key in [
        header::CONTENT_TYPE,
        header::CACHE_CONTROL,
        header::ALLOW,
        header::CONTENT_SECURITY_POLICY,
    ] {
        if let Some(value) = upstream.headers().get(&key) {
            response = response.header(&key, value);
        }
    }
    let mut body = Vec::new();
    loop {
        match upstream.chunk().await {
            Ok(Some(chunk)) => {
                if body.len() + chunk.len() > MAX_UPSTREAM_BYTES {
                    return StatusCode::BAD_GATEWAY.into_response();
                }
                body.extend_from_slice(&chunk);
            }
            Ok(None) => break,
            Err(_) => return StatusCode::BAD_GATEWAY.into_response(),
        }
    }
    let mut response = response
        .body(Body::from(body))
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response());
    response.headers_mut().insert(
        header::X_CONTENT_TYPE_OPTIONS,
        HeaderValue::from_static("nosniff"),
    );
    response
}

async fn forward_artifact(
    bun: BunOrigin,
    head: bool,
    target: String,
    headers: HeaderMap,
) -> Response {
    let Some(origin) = bun.filter(|value| value.is_loopback()) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let path = target.split('?').next().unwrap_or("");
    let allowed = matches!(
        path,
        "/api/v1/artcraft/preview/artifact" | "/api/v1/artcraft/preview/artifact/"
    );
    if !allowed || !target.starts_with('/') || target.contains(['\r', '\n']) {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    let Ok(url) = reqwest::Url::parse(&format!("{}{target}", origin.as_origin_string())) else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    if url.path() != path {
        return StatusCode::BAD_GATEWAY.into_response();
    }
    let Ok(client) = reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(std::time::Duration::from_secs(10))
        .build()
    else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let mut request = if head {
        client.head(url)
    } else {
        client.get(url)
    };
    for key in [
        header::HOST,
        header::COOKIE,
        header::ACCEPT,
        header::ORIGIN,
        "sec-fetch-site".parse::<header::HeaderName>().unwrap(),
        "x-forwarded-proto".parse::<header::HeaderName>().unwrap(),
    ] {
        for value in headers.get_all(&key) {
            request = request.header(&key, value);
        }
    }
    let Ok(upstream) = request.send().await else {
        return StatusCode::BAD_GATEWAY.into_response();
    };
    let status =
        StatusCode::from_u16(upstream.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
    let mut builder = Response::builder().status(status);
    for key in [
        header::CONTENT_TYPE,
        header::CONTENT_LENGTH,
        header::CACHE_CONTROL,
        header::X_CONTENT_TYPE_OPTIONS,
        header::CONTENT_SECURITY_POLICY,
        header::ALLOW,
    ] {
        if let Some(value) = upstream.headers().get(&key) {
            builder = builder.header(&key, value);
        }
    }
    let body = if head {
        Body::empty()
    } else {
        let stream =
            futures_util::stream::unfold((upstream, false), |(mut upstream, done)| async move {
                if done {
                    return None;
                }
                match tokio::time::timeout(std::time::Duration::from_secs(30), upstream.chunk())
                    .await
                {
                    Ok(Ok(Some(chunk))) => {
                        Some((Ok::<_, std::io::Error>(chunk), (upstream, false)))
                    }
                    Ok(Ok(None)) => None,
                    Ok(Err(error)) => Some((Err(std::io::Error::other(error)), (upstream, true))),
                    Err(_) => Some((
                        Err(std::io::Error::new(
                            std::io::ErrorKind::TimedOut,
                            "upstream read timeout",
                        )),
                        (upstream, true),
                    )),
                }
            });
        Body::from_stream(stream)
    };
    builder
        .body(body)
        .unwrap_or_else(|_| StatusCode::BAD_GATEWAY.into_response())
}

async fn authorize_request(
    sessions: Arc<SessionSource>,
    headers: HeaderMap,
    path: &str,
    method: &str,
) -> AuthDecision {
    let required = auth::required_role(path, method);
    tokio::task::spawn_blocking(move || {
        let Some(now) = auth::now_ms() else {
            return AuthDecision::AskBun;
        };
        auth::authorize(&sessions, &headers, required, now)
    })
    .await
    .unwrap_or(AuthDecision::AskBun)
}

fn param(query: &str, name: &str) -> Option<String> {
    form_urlencoded::parse(query.as_bytes())
        .find(|(key, _)| key == name)
        .map(|(_, value)| value.into_owned())
}

fn percent_decode(raw: &str) -> Result<String, ()> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'%' {
            let high = bytes.get(at + 1).and_then(|b| (*b as char).to_digit(16));
            let low = bytes.get(at + 2).and_then(|b| (*b as char).to_digit(16));
            let (Some(high), Some(low)) = (high, low) else {
                return Err(());
            };
            out.push((high * 16 + low) as u8);
            at += 3;
        } else {
            out.push(bytes[at]);
            at += 1;
        }
    }
    String::from_utf8(out).map_err(|_| ())
}

fn raw_job_id(path: &str) -> Option<&str> {
    let rest = path.strip_prefix("/api/v1/artcraft/jobs/")?;
    let rest = rest.strip_suffix('/').unwrap_or(rest);
    (!rest.is_empty() && !rest.contains('/')).then_some(rest)
}

pub(crate) async fn catalog(
    State((sessions, bun)): State<RouteState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return reject_method(method, headers, "GET, HEAD");
    }
    match authorize_request(sessions, headers.clone(), uri.path(), method.as_str()).await {
        AuthDecision::Denied => return unauthorized(),
        AuthDecision::AskBun => {
            return forward(bun, &method, target(&uri), headers, Bytes::new()).await
        }
        AuthDecision::Allowed => {}
    }
    let query = uri.query().unwrap_or("").to_owned();
    let read = tokio::task::spawn_blocking(move || {
        let dirs = paths::dirs(None);
        let root = dirs.root.to_string_lossy().into_owned();
        match state::read_install_state(&dirs) {
            Parsed::Value(install) => Some((install, root)),
            Parsed::Unsupported => None,
        }
    })
    .await;
    let (install, root) = match read {
        Ok(Some(value)) => value,
        Ok(None) => return forward(bun, &method, target(&uri), headers, Bytes::new()).await,
        Err(_) => return internal_error(),
    };
    let query_value = param(&query, "q").or_else(|| param(&query, "query"));
    let priority = param(&query, "priority")
        .map(|value| value.to_uppercase())
        .filter(|value| matches!(value.as_str(), "P0" | "P1" | "P2" | "P3" | "P4" | "P5"));
    let format = param(&query, "format");
    let category = param(&query, "category");
    let matched = manifest::search(
        query_value.as_deref(),
        priority.as_deref(),
        format.as_deref(),
        category.as_deref(),
    );
    let apps: Vec<Json> = matched
        .iter()
        .map(|entry| {
            let mut pairs = match entry {
                Json::Object(pairs) => pairs.clone(),
                _ => Vec::new(),
            };
            let platform = manifest::platform_json(entry);
            let app_id = entry.get("id").and_then(Json::as_str).unwrap_or("");
            let install_record = match install.app(app_id) {
                Some(value) if !matches!(value, Json::Null) => value.clone(),
                _ => manifest::default_install(entry),
            };
            pairs.push(("platform".to_owned(), platform));
            pairs.push(("install".to_owned(), install_record));
            Json::Object(pairs)
        })
        .collect();
    let measurement = memory::measure().await;
    let catalog = Json::object(vec![
        ("manifestVersion", Json::string(manifest::version())),
        ("storageRoot", Json::string(root)),
        ("totalApps", Json::Number(manifest::apps().len() as f64)),
        ("apps", Json::Array(apps)),
        ("memory", measurement.to_json()),
    ]);
    native_json(StatusCode::OK, json_body(&catalog))
}

enum JobsOutcome {
    Ready(Vec<Json>),
    Fallback,
    Internal,
}

pub(crate) async fn jobs_list(
    State((sessions, bun)): State<RouteState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let body = match read_mutation_body(&method, &headers, body).await {
        Ok(body) => body,
        Err(response) => return response,
    };
    if method == Method::POST {
        if let Some(response) = csrf_rejection(&method, &headers) {
            return response;
        }
        match authorize_request(sessions, headers.clone(), uri.path(), method.as_str()).await {
            AuthDecision::Denied => return unauthorized(),
            AuthDecision::AskBun => {
                return forward(bun, &method, target(&uri), headers, body.clone()).await
            }
            AuthDecision::Allowed => {}
        }
        return crate::routes::not_ported(uri).await.into_response();
    }
    if method != Method::GET && method != Method::HEAD {
        return reject_method(method, headers, "GET, HEAD, POST");
    }
    match authorize_request(sessions, headers.clone(), uri.path(), method.as_str()).await {
        AuthDecision::Denied => return unauthorized(),
        AuthDecision::AskBun => {
            return forward(bun, &method, target(&uri), headers, body.clone()).await
        }
        AuthDecision::Allowed => {}
    }
    let query = uri.query().unwrap_or("").to_owned();
    let tenant = param(&query, "tenantId");
    let project = param(&query, "projectId");
    let outcome = tokio::task::spawn_blocking(move || {
        let dirs = paths::dirs(None);
        if paths::ensure_dirs(&dirs).is_err() {
            return JobsOutcome::Internal;
        }
        match state::read_jobs(&dirs) {
            Parsed::Unsupported => JobsOutcome::Fallback,
            Parsed::Value(jobs) => {
                match state::list_jobs(jobs.as_ref(), tenant.as_deref(), project.as_deref()) {
                    Ok(jobs) => JobsOutcome::Ready(jobs),
                    Err(ListJobsError::Fallback) => JobsOutcome::Fallback,
                    Err(ListJobsError::Internal) => JobsOutcome::Internal,
                }
            }
        }
    })
    .await;
    let jobs = match outcome {
        Ok(JobsOutcome::Ready(jobs)) => jobs,
        Ok(JobsOutcome::Fallback) => {
            return forward(bun, &method, target(&uri), headers, body).await
        }
        Ok(JobsOutcome::Internal) | Err(_) => return internal_error(),
    };
    let measurement = memory::measure().await;
    let response = Json::object(vec![
        ("jobs", Json::Array(jobs)),
        ("memory", measurement.to_json()),
    ]);
    native_json(StatusCode::OK, json_body(&response))
}

enum JobOutcome {
    Lookup(JobLookup),
    Fallback,
    Internal,
}

pub(crate) async fn job_item(
    State((sessions, bun)): State<RouteState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
    body: Body,
) -> Response {
    let body = match read_mutation_body(&method, &headers, body).await {
        Ok(body) => body,
        Err(response) => return response,
    };
    let unported_delete = method == Method::DELETE;
    if unported_delete {
        if let Some(response) = csrf_rejection(&method, &headers) {
            return response;
        }
    } else if method != Method::GET && method != Method::HEAD {
        return reject_method(method, headers, "GET, HEAD, DELETE");
    }
    let Some(raw) = raw_job_id(uri.path()) else {
        return native_error(StatusCode::BAD_REQUEST, "job id required");
    };
    let Ok(id) = percent_decode(raw) else {
        return native_error(StatusCode::BAD_REQUEST, "malformed_path");
    };
    if id.is_empty() {
        return native_error(StatusCode::BAD_REQUEST, "job id required");
    }
    match authorize_request(sessions, headers.clone(), uri.path(), method.as_str()).await {
        AuthDecision::Denied => return unauthorized(),
        AuthDecision::AskBun => {
            return forward(bun, &method, target(&uri), headers, body.clone()).await
        }
        AuthDecision::Allowed => {}
    }
    if unported_delete {
        return crate::routes::not_ported(uri).await.into_response();
    }
    let outcome = tokio::task::spawn_blocking(move || {
        let dirs = paths::dirs(None);
        if paths::ensure_dirs(&dirs).is_err() {
            return JobOutcome::Internal;
        }
        match state::read_jobs(&dirs) {
            Parsed::Unsupported => JobOutcome::Fallback,
            Parsed::Value(jobs) => JobOutcome::Lookup(state::find_job(jobs.as_ref(), &id)),
        }
    })
    .await;
    match outcome {
        Ok(JobOutcome::Fallback) => forward(bun, &method, target(&uri), headers, body).await,
        Ok(JobOutcome::Internal) | Err(_) => internal_error(),
        Ok(JobOutcome::Lookup(lookup)) => match lookup {
            JobLookup::Missing => native_error(StatusCode::NOT_FOUND, "job not found"),
            JobLookup::EmptyBody => native_json(StatusCode::OK, Vec::new()),
            JobLookup::Value(job) => native_json(StatusCode::OK, json_body(&job)),
        },
    }
}

enum ArtifactOutcome {
    Ready {
        file: std::fs::File,
        mime_type: String,
        size_bytes: u64,
    },
    Path(PathError),
    NotFound,
    Internal,
}

fn read_artifact_file(resolved: state::ResolvedArtifact) -> Result<ArtifactOutcome, ()> {
    let mut options = std::fs::OpenOptions::new();
    options.read(true);
    #[cfg(target_os = "linux")]
    {
        use nix::fcntl::OFlag;
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags((OFlag::O_NOFOLLOW | OFlag::O_NONBLOCK).bits());
    }
    let file = options.open(&resolved.full_path).map_err(|_| ())?;
    let metadata = file.metadata().map_err(|_| ())?;
    if !metadata.is_file() {
        return Err(());
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::io::AsRawFd;
        let opened =
            std::fs::read_link(format!("/proc/self/fd/{}", file.as_raw_fd())).map_err(|_| ())?;
        if !paths::is_path_inside(&opened, &resolved.real_dir)
            || !paths::is_path_inside(&opened, &resolved.canonical_cache)
            || !paths::is_path_inside(&opened, &resolved.canonical_root)
        {
            return Ok(ArtifactOutcome::Path(PathError {
                code: "PATH_ESCAPE",
                message: "Artifact resolved outside cache directory".into(),
            }));
        }
    }
    #[cfg(not(target_os = "linux"))]
    {
        let opened = std::fs::canonicalize(&resolved.full_path).map_err(|_| ())?;
        if !paths::is_path_inside(&opened, &resolved.real_dir)
            || !paths::is_path_inside(&opened, &resolved.canonical_cache)
            || !paths::is_path_inside(&opened, &resolved.canonical_root)
        {
            return Ok(ArtifactOutcome::Path(PathError {
                code: "PATH_ESCAPE",
                message: "Artifact resolved outside cache directory".into(),
            }));
        }
    }
    Ok(ArtifactOutcome::Ready {
        size_bytes: metadata.len(),
        file,
        mime_type: resolved.mime_type,
    })
}

pub(crate) async fn artifact(
    State((sessions, bun)): State<RouteState>,
    method: Method,
    uri: Uri,
    headers: HeaderMap,
) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return reject_method(method, headers, "GET, HEAD");
    }
    let head = method == Method::HEAD;
    match authorize_request(sessions, headers.clone(), uri.path(), method.as_str()).await {
        AuthDecision::Denied => return unauthorized(),
        AuthDecision::AskBun => return forward_artifact(bun, head, target(&uri), headers).await,
        AuthDecision::Allowed => {}
    }
    let query = uri.query().unwrap_or("").to_owned();
    let key = param(&query, "key")
        .map(|value| paths::trim_js(&value).to_owned())
        .unwrap_or_default();
    let file = param(&query, "file")
        .map(|value| paths::trim_js(&value).to_owned())
        .unwrap_or_default();
    if key.is_empty() || file.is_empty() {
        return native_error(StatusCode::BAD_REQUEST, "key and file are required");
    }
    let tenant = param(&query, "tenantId");
    let project = param(&query, "projectId");
    let outcome = tokio::task::spawn_blocking(move || {
        let scope = match paths::normalize_scope(tenant.as_deref(), project.as_deref()) {
            Ok(scope) => scope,
            Err(error) => return ArtifactOutcome::Path(error),
        };
        let dirs = paths::dirs(None);
        match state::resolve_artifact(&dirs, &scope, &key, &file) {
            Err(PreviewFailure::Path(error)) => ArtifactOutcome::Path(error),
            Err(PreviewFailure::Internal) => ArtifactOutcome::Internal,
            Ok(PreviewResolution::NotFound) => ArtifactOutcome::NotFound,
            Ok(PreviewResolution::Ready(resolved)) => match read_artifact_file(resolved) {
                Ok(outcome) => outcome,
                Err(()) => ArtifactOutcome::Internal,
            },
        }
    })
    .await;
    let (file, mime_type, size_bytes) = match outcome {
        Ok(ArtifactOutcome::Ready {
            file,
            mime_type,
            size_bytes,
        }) => (file, mime_type, size_bytes),
        Ok(ArtifactOutcome::Path(error)) => return path_error(&error),
        Ok(ArtifactOutcome::NotFound) => {
            return native_error(StatusCode::NOT_FOUND, "artifact not found or unauthorized")
        }
        Ok(ArtifactOutcome::Internal) | Err(_) => {
            return native_error(StatusCode::INTERNAL_SERVER_ERROR, "artifact read failed")
        }
    };
    let body = if head {
        drop(file);
        Body::empty()
    } else {
        let stream = futures_util::stream::unfold(
            (tokio::fs::File::from_std(file), false),
            |(mut file, done)| async move {
                if done {
                    return None;
                }
                let mut buffer = vec![0u8; 64 * 1024];
                match file.read(&mut buffer).await {
                    Ok(0) => None,
                    Ok(count) => {
                        buffer.truncate(count);
                        Some((Ok::<_, std::io::Error>(buffer), (file, false)))
                    }
                    Err(error) => Some((Err(error), (file, true))),
                }
            },
        );
        Body::from_stream(stream)
    };
    let mut response = Response::builder()
        .status(StatusCode::OK)
        .header(header::CONTENT_TYPE, mime_type.as_str())
        .header(header::CONTENT_LENGTH, size_bytes.to_string())
        .header(header::CACHE_CONTROL, "private, max-age=300")
        .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
        .header("x-mso-native-handler", MARKER)
        .body(body)
        .unwrap_or_else(|_| {
            native_error(StatusCode::INTERNAL_SERVER_ERROR, "artifact read failed")
        });
    if mime_type.contains("svg") || mime_type.contains("html") {
        response.headers_mut().insert(
            header::CONTENT_SECURITY_POLICY,
            HeaderValue::from_static("sandbox"),
        );
    }
    response
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decodes_percent_paths_like_next_router() {
        assert_eq!(percent_decode("ac%5F1").unwrap(), "ac_1");
        assert_eq!(percent_decode("%E2%9C%93").unwrap(), "\u{2713}");
        assert!(percent_decode("%ZZ").is_err());
        assert!(percent_decode("%FF").is_err());
        assert_eq!(raw_job_id("/api/v1/artcraft/jobs/ac_1/"), Some("ac_1"));
        assert_eq!(raw_job_id("/api/v1/artcraft/jobs/"), None);
    }
}
