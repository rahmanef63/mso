mod workers;

use crate::asset_response::serve_file;
use crate::assets::{AssetError, AssetRoot};
use crate::csp::{shell_csp, generate_nonce, inject_script_nonces};
use crate::csrf::{is_cross_origin_mutation, skips_browser_csrf};
use crate::fs_files::{self, FileAnswer};
use crate::fs_jail;
use crate::http::{
    read_request_with_limit, write_managed_response, write_native_response,
    write_native_response_with_len, write_response, ParsedRequest, ReadError,
};
use crate::managed::{
    has_dot_segment, is_blocked_managed_path, is_machine_protocol_path, HostClass, ManagedHostConfig,
};
use crate::origin::HostOrigin;
use crate::ownership::AUTH_ME;
use crate::proxy::{
    forward_api_request, forward_api_request_with_mcp, forward_managed_http,
    match_route_policy, ForwardRequest, ProxyResponse, GLOBAL_MAX_BODY_BYTES,
};
use crate::sse::{
    is_assistant_stream_path, is_term_stream_path, stream_sse_request, SseRequest,
    ASSISTANT_MAX_BODY_BYTES,
};
use crate::sys_api;
use crate::ws::{is_websocket_upgrade, tunnel_websocket, WsUpgradeRequest};
use std::fs;
use std::io;
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

const MAX_CONCURRENT_CONNS: usize = 64;
const DEFAULT_UNKNOWN_ROUTE_BODY_LIMIT: usize = 16 * 1024;
const NATIVE_FS_SEARCH_MAX_RESULTS: usize = 50;

#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub port: u16,
    pub assets: AssetRoot,
    pub api_origin: Option<HostOrigin>,
    pub managed_hosts: ManagedHostConfig,
    pub native_metrics: bool,
    pub native_fs_root: Option<PathBuf>,
}

pub struct RunningServer {
    addr: SocketAddr,
    stop: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
}

impl RunningServer {
    pub fn addr(&self) -> SocketAddr {
        self.addr
    }

    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::SeqCst);
        let _ = TcpStream::connect(self.addr);
        if let Some(handle) = self.join.take() {
            let _ = handle.join();
        }
    }
}

impl Drop for RunningServer {
    fn drop(&mut self) {
        self.stop();
    }
}

/// One of `MAX_CONCURRENT_CONNS`, given back even when the handler panics.
struct ConnectionSlot(Arc<AtomicUsize>);

impl Drop for ConnectionSlot {
    fn drop(&mut self) {
        self.0.fetch_sub(1, Ordering::AcqRel);
    }
}

pub fn start_loopback_server(config: ServerConfig) -> io::Result<RunningServer> {
    start_loopback_server_with(config, HostHandlers::default())
}

const ALFA_PEERS: &str = "/api/v1/alfa/peers";
pub type PeerHandler = dyn Fn(&HostOrigin, &ForwardRequest<'_>) -> ProxyResponse + Send + Sync;

/// Answers a request, or returns `None` to send it on to Bun.
pub type NativeHandler = dyn Fn(&ForwardRequest<'_>) -> Option<ProxyResponse> + Send + Sync;

/// Routes whose code lives outside this crate. The static and desktop shells have none.
#[derive(Clone, Default)]
pub struct HostHandlers {
    pub peers: Option<Arc<PeerHandler>>,
    /// `GET /api/auth/me`.
    pub auth_me: Option<Arc<NativeHandler>>,
    /// File reads (`fs_files`).
    pub files: Option<Arc<fs_files::FileReads>>,
    /// Only set by a host explicitly paired with its UI build.
    pub worker: Option<Arc<ProxyResponse>>,
    pub changelog: bool,
}

pub fn start_loopback_server_with(
    config: ServerConfig,
    handlers: HostHandlers,
) -> io::Result<RunningServer> {
    let listener = TcpListener::bind(("127.0.0.1", config.port))?;
    let addr = listener.local_addr()?;
    let stop = Arc::new(AtomicBool::new(false));
    let active = Arc::new(AtomicUsize::new(0));
    let stop_flag = Arc::clone(&stop);
    let shared_cfg = Arc::new(config);

    let join = thread::spawn(move || {
        let workers = workers::Workers::default();
        for incoming in listener.incoming() {
            if stop_flag.load(Ordering::SeqCst) {
                break;
            }
            let Ok(mut stream) = incoming else {
                // Out of descriptors, most likely: wait instead of spinning on accept.
                thread::sleep(Duration::from_millis(50));
                continue;
            };
            if active.load(Ordering::Acquire) >= MAX_CONCURRENT_CONNS {
                let _ = write_response(&mut stream, 503, "text/plain; charset=utf-8", &[], b"busy");
                continue;
            }
            active.fetch_add(1, Ordering::AcqRel);
            let cfg = Arc::clone(&shared_cfg);
            let handlers = handlers.clone();
            let slot = ConnectionSlot(Arc::clone(&active));
            // A failed spawn drops the closure, which closes the socket and frees the slot.
            let _ = workers.dispatch(move || {
                let _slot = slot;
                handle_connection(&mut stream, &cfg, &handlers);
            });
        }
    });

    Ok(RunningServer { addr, stop, join: Some(join) })
}

fn route_body_limit(cfg: &ServerConfig, method: &str, target: &str, host: Option<&str>) -> usize {
    match cfg.managed_hosts.classify_host(host) {
        HostClass::ManagedApp(_) => GLOBAL_MAX_BODY_BYTES,
        HostClass::UnclaimedAppNamespace => DEFAULT_UNKNOWN_ROUTE_BODY_LIMIT,
        HostClass::Cockpit => {
            if target == ALFA_PEERS {
                // JSON escapes may expand each byte of the 24 KiB text budget sixfold.
                return if method == "POST" { 6 * 24 * 1024 + 1024 } else { 0 };
            }
            if is_assistant_stream_path(target) {
                return if method == "POST" {
                    ASSISTANT_MAX_BODY_BYTES
                } else {
                    DEFAULT_UNKNOWN_ROUTE_BODY_LIMIT
                };
            }
            match match_route_policy(target) {
                Some(policy) if policy.methods.contains(&method) => policy.max_body_bytes,
                Some(policy) => policy.max_body_bytes.max(DEFAULT_UNKNOWN_ROUTE_BODY_LIMIT),
                None => DEFAULT_UNKNOWN_ROUTE_BODY_LIMIT,
            }
        }
    }
}

fn to_forward_req(req: &ParsedRequest) -> ForwardRequest<'_> {
    ForwardRequest {
        method: &req.method,
        target: &req.target,
        host: req.host.as_deref(),
        cookie: req.cookie.as_deref(),
        authorization: req.authorization.as_deref(),
        content_type: req.content_type.as_deref(),
        accept: req.accept.as_deref(),
        origin: req.origin.as_deref(),
        sec_fetch_site: req.sec_fetch_site.as_deref(),
        body: &req.body,
    }
}

fn to_ws_req<'a>(req: &'a ParsedRequest, managed_app_host: Option<&'a str>) -> WsUpgradeRequest<'a> {
    WsUpgradeRequest {
        target: &req.target,
        host: req.host.as_deref(),
        cookie: req.cookie.as_deref(),
        origin: req.origin.as_deref(),
        upgrade: req.upgrade.as_deref(),
        connection: req.connection.as_deref(),
        sec_websocket_key: req.sec_websocket_key.as_deref(),
        sec_websocket_version: req.sec_websocket_version.as_deref(),
        sec_websocket_protocol: req.sec_websocket_protocol.as_deref(),
        sec_websocket_extensions: req.sec_websocket_extensions.as_deref(),
        managed_app_host,
        client_head: &req.ws_head,
    }
}

fn to_sse_req(req: &ParsedRequest) -> SseRequest<'_> {
    SseRequest {
        method: &req.method,
        target: &req.target,
        host: req.host.as_deref(),
        cookie: req.cookie.as_deref(),
        last_event_id: req.last_event_id.as_deref(),
        content_type: req.content_type.as_deref(),
        origin: req.origin.as_deref(),
        sec_fetch_site: req.sec_fetch_site.as_deref(),
        body: &req.body,
    }
}

fn is_term_ws_path(target: &str) -> bool {
    let path = target.split_once('?').map_or(target, |(p, _)| p);
    path.starts_with("/api/v1/term/") && !has_dot_segment(target) && !path.contains("..") && !path.contains('\\')
}

/// Exact browser consent route. The asset root reserves /oauth for the machine
/// endpoints, so without this the consent page 404s under mso-shell-host.
fn is_oauth_consent_path(target: &str) -> bool {
    let path = target.split_once('?').map_or(target, |(p, _)| p);
    path == "/oauth/authorize" && !path.contains("..") && !path.contains('\\')
}

/// Bun rewrites `/sw.js` to the generated worker before static files. The asset
/// jail would 404 the dotted name, so the shell host performs the same rewrite.
fn rewrite_service_worker(req: &mut ParsedRequest) {
    if req.method != "GET" && req.method != "HEAD" {
        return;
    }
    let (path, query) = req.target.split_once('?').map_or((req.target.as_str(), None), |(p, q)| (p, Some(q)));
    if path != "/sw.js" {
        return;
    }
    req.target = match query {
        Some(q) => format!("/api/sw?{q}"),
        None => "/api/sw".to_string(),
    };
}

fn is_integration_document(target: &str) -> bool {
    let path = target.split_once('?').map_or(target, |(p, _)| p);
    matches!(path, "/integrations" | "/integrations/embed" | "/integrations/manager")
}

fn hex_val(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn percent_decode_query(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b'%' if i + 2 < bytes.len() => {
                if let (Some(hi), Some(lo)) = (hex_val(bytes[i + 1]), hex_val(bytes[i + 2])) {
                    out.push((hi << 4) | lo);
                    i += 3;
                } else {
                    out.push(b'%');
                    i += 1;
                }
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn extract_query_param(query_str: &str, key: &str) -> Option<String> {
    if query_str.is_empty() {
        return None;
    }
    for pair in query_str.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        if k == key {
            return Some(percent_decode_query(v));
        }
    }
    None
}

fn escape_json_str(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\x08' => out.push_str("\\b"),
            '\x0c' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 || c == '\x7f' => {
                use std::fmt::Write as _;
                let _ = write!(&mut out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out
}

fn encode_fs_matches_json(matches: &[String]) -> String {
    let mut out = String::from(r#"{"matches":["#);
    for (idx, item) in matches.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        out.push('"');
        out.push_str(&escape_json_str(item));
        out.push('"');
    }
    out.push_str("]}");
    out
}

fn encode_fs_list_json(listing: &fs_jail::JailedDirListing) -> String {
    use std::fmt::Write as _;
    let mut out = String::from(r#"{"path":""#);
    out.push_str(&escape_json_str(&listing.path));
    out.push_str(r#"","parent":"#);
    match &listing.parent {
        Some(parent) => {
            out.push('"');
            out.push_str(&escape_json_str(parent));
            out.push('"');
        }
        None => out.push_str("null"),
    }
    out.push_str(r#","entries":["#);
    for (idx, entry) in listing.entries.iter().enumerate() {
        if idx > 0 {
            out.push(',');
        }
        let _ = write!(
            &mut out,
            r#"{{"name":"{}","kind":"{}","size":{},"mtime_ms":{}}}"#,
            escape_json_str(&entry.name),
            entry.kind,
            entry.size,
            entry.mtime_ms
        );
    }
    out.push_str("]}");
    out
}

fn encode_json_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    out.push_str(&escape_json_str(value));
    out.push('"');
    out
}

fn encode_fs_usage_json(usage: &fs_jail::JailedUsage) -> String {
    format!(
        r#"{{"path":"{}","bytes":{},"files":{},"dirs":{},"truncated":{}}}"#,
        escape_json_str(&usage.path),
        usage.bytes,
        usage.files,
        usage.dirs,
        usage.truncated,
    )
}

fn is_not_found_io_message(msg: &str) -> bool {
    let lower = msg.to_ascii_lowercase();
    lower.contains("no such file")
        || lower.contains("os error 2")
        || lower.contains("not found")
        || lower.contains("cannot find the")
}

fn write_native_fs_error(stream: &mut TcpStream, err: fs_jail::FsJailError, fallback_code: &str) {
    let (status, code) = match err {
        fs_jail::FsJailError::SensitivePathDenied => (403, "sensitive_path_denied"),
        fs_jail::FsJailError::TraversalBlocked => (400, "traversal_blocked"),
        fs_jail::FsJailError::InvalidPath
        | fs_jail::FsJailError::NotADirectory
        | fs_jail::FsJailError::NotAFile => (400, "invalid_path"),
        fs_jail::FsJailError::FileTooLarge => (413, "file_too_large"),
        fs_jail::FsJailError::InvalidUtf8 => (422, "invalid_utf8"),
        fs_jail::FsJailError::Io(ref msg) if is_not_found_io_message(msg) => (404, "not_found"),
        fs_jail::FsJailError::Io(_) => (500, fallback_code),
    };
    let body = format!(r#"{{"error":"{code}"}}"#);
    let _ = write_native_response(
        stream,
        status,
        "application/json; charset=utf-8",
        &[
            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
            ("Cache-Control".into(), "no-store".into()),
        ],
        body.as_bytes(),
    );
}

fn try_handle_native_api(stream: &mut TcpStream, cfg: &ServerConfig, req: &ParsedRequest) -> bool {
    let (path, query_str) = req.target.split_once('?').map_or((req.target.as_str(), ""), |(p, q)| (p, q));

    if cfg.native_metrics && sys_api::is_sys_read(path) {
        let reply = sys_api::respond(cfg.api_origin.as_ref(), &req.method, path, req.cookie.as_deref());
        let _ = write_native_response(stream, reply.status, &reply.content_type, &reply.extra_headers, &reply.body);
        return true;
    }

    let is_fs_read = matches!(path, "/api/v1/fs/search" | "/api/v1/fs/list" | "/api/v1/fs/read" | "/api/v1/fs/usage");
    if cfg.native_fs_root.is_none() || !is_fs_read {
        return false;
    }
    if let Some(denied) = crate::native_auth::refuse(cfg.api_origin.as_ref(), &req.method, path, req.cookie.as_deref()) {
        let _ = write_native_response(stream, denied.status, &denied.content_type, &denied.extra_headers, &denied.body);
        return true;
    }

    if let Some(root) = &cfg.native_fs_root {
        if path == "/api/v1/fs/search" {
            let query = extract_query_param(query_str, "q").unwrap_or_default();
            if query.bytes().any(|b| b == 0) {
                let _ = write_native_response(
                    stream,
                    400,
                    "application/json; charset=utf-8",
                    &[
                        ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                        ("Cache-Control".into(), "no-store".into()),
                    ],
                    br#"{"error":"invalid_query"}"#,
                );
                return true;
            }
            match fs_jail::search_jailed_files(root, &query, NATIVE_FS_SEARCH_MAX_RESULTS) {
                Ok(matches) => {
                    let body = encode_fs_matches_json(&matches);
                    let _ = write_native_response(
                        stream,
                        200,
                        "application/json; charset=utf-8",
                        &[
                            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        body.as_bytes(),
                    );
                }
                Err(_) => {
                    let _ = write_native_response(
                        stream,
                        500,
                        "application/json; charset=utf-8",
                        &[
                            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        br#"{"error":"native_fs_search_failed"}"#,
                    );
                }
            }
            return true;
        }

        if path == "/api/v1/fs/list" {
            let rel = extract_query_param(query_str, "path").unwrap_or_default();
            match fs_jail::list_jailed_dir_with_meta(root, &rel) {
                Ok(listing) => {
                    let body = encode_fs_list_json(&listing);
                    let _ = write_native_response(
                        stream,
                        200,
                        "application/json; charset=utf-8",
                        &[
                            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        body.as_bytes(),
                    );
                }
                Err(err) => write_native_fs_error(stream, err, "native_fs_list_failed"),
            }
            return true;
        }

        if path == "/api/v1/fs/read" {
            let rel = extract_query_param(query_str, "path").unwrap_or_default();
            match fs_jail::read_jailed_text(root, &rel, fs_jail::DEFAULT_MAX_READ_BYTES) {
                Ok(content) => {
                    let body = encode_json_string(&content);
                    let _ = write_native_response(
                        stream,
                        200,
                        "application/json; charset=utf-8",
                        &[
                            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        body.as_bytes(),
                    );
                }
                Err(err) => write_native_fs_error(stream, err, "native_fs_read_failed"),
            }
            return true;
        }

        if path == "/api/v1/fs/usage" {
            let rel = extract_query_param(query_str, "path").unwrap_or_default();
            match fs_jail::compute_jailed_usage(root, &rel) {
                Ok(usage) => {
                    let body = encode_fs_usage_json(&usage);
                    let _ = write_native_response(
                        stream,
                        200,
                        "application/json; charset=utf-8",
                        &[
                            ("X-MSO-Native-Handler".into(), "fs_jail".into()),
                            ("Cache-Control".into(), "no-store".into()),
                        ],
                        body.as_bytes(),
                    );
                }
                Err(err) => write_native_fs_error(stream, err, "native_fs_usage_failed"),
            }
            return true;
        }
    }

    false
}

fn handle_managed_app(stream: &mut TcpStream, cfg: &ServerConfig, req: &ParsedRequest, app_id: &str) {
    if is_blocked_managed_path(&req.target) {
        let _ = write_response(stream, 404, "text/plain; charset=utf-8", &[], b"Not Found");
        return;
    }
    if is_cross_origin_mutation(
        &req.method,
        req.sec_fetch_site.as_deref(),
        req.origin.as_deref(),
        req.host.as_deref(),
        req.x_forwarded_host.as_deref(),
        req.cookie.as_deref(),
    ) {
        let _ = write_response(
            stream,
            403,
            "application/json; charset=utf-8",
            &[("Cache-Control".into(), "no-store".into())],
            br#"{"error":"cross_origin_blocked"}"#,
        );
        return;
    }
    let Some(upstream) = &cfg.api_origin else {
        let _ = write_response(stream, 404, "text/plain; charset=utf-8", &[], b"Not Found");
        return;
    };
    if is_websocket_upgrade(req.upgrade.as_deref()) {
        if req.method != "GET" {
            let _ = write_response(
                stream,
                405,
                "text/plain; charset=utf-8",
                &[("Allow".into(), "GET".into())],
                b"method not allowed",
            );
            return;
        }
        let _ = tunnel_websocket(stream, upstream, &to_ws_req(req, Some(app_id)));
        return;
    }
    let proxied = forward_managed_http(upstream, app_id, &to_forward_req(req), Some(req));
    let _ = write_managed_response(
        stream,
        proxied.status,
        &proxied.content_type,
        &proxied.extra_headers,
        &proxied.body,
    );
}

/// A reload of a client route that names a file, such as `/editor/home/x/notes.txt`.
/// Chunk loads never qualify: HTML in place of a missing script cannot be recovered from.
fn is_document_navigation(req: &ParsedRequest) -> bool {
    if req.target.starts_with("/_app/") {
        return false;
    }
    match req.sec_fetch_dest.as_deref() {
        Some(dest) => dest.eq_ignore_ascii_case("document"),
        None => req.accept.as_deref().is_some_and(|accept| accept.to_ascii_lowercase().contains("text/html")),
    }
}

fn handle_connection(stream: &mut TcpStream, cfg: &ServerConfig, handlers: &HostHandlers) {
    let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));

    let req = match read_request_with_limit(stream, |method, target, host| {
        route_body_limit(cfg, method, target, host)
    }) {
        Ok(r) => r,
        Err(ReadError::PayloadTooLarge) => {
            let _ = write_response(
                stream,
                413,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                br#"{"error":"request_too_large"}"#,
            );
            return;
        }
        Err(ReadError::BadRequest) => {
            let _ = write_response(stream, 400, "text/plain; charset=utf-8", &[], b"bad request");
            return;
        }
    };

    match cfg.managed_hosts.classify_host(req.host.as_deref()) {
        HostClass::UnclaimedAppNamespace => {
            let _ = write_response(
                stream,
                404,
                "text/plain; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                b"Not Found",
            );
            return;
        }
        HostClass::ManagedApp(app_id) => {
            handle_managed_app(stream, cfg, &req, &app_id);
            return;
        }
        HostClass::Cockpit => {}
    }

    let mut req = req;
    rewrite_service_worker(&mut req);

    let req_path = req.target.split_once('?').map_or(req.target.as_str(), |(p, _)| p);
    if req_path == "/healthz" {
        const HEALTHZ_BODY: &[u8] = concat!(
            r#"{"ok":true,"runtime":"mso-shell-host","buildSha":"#,
            env!("MSO_RUST_BUILD_SHA_JSON"),
            "}",
        ).as_bytes();
        if req.method == "GET" {
            let _ = write_native_response(
                stream,
                200,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                HEALTHZ_BODY,
            );
        } else if req.method == "HEAD" {
            let _ = write_native_response_with_len(
                stream,
                200,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                HEALTHZ_BODY.len(),
                &[],
            );
        } else {
            let _ = write_native_response(
                stream,
                405,
                "application/json; charset=utf-8",
                &[
                    ("Allow".into(), "GET, HEAD".into()),
                    ("Cache-Control".into(), "no-store".into()),
                ],
                br#"{"error":"method_not_allowed"}"#,
            );
        }
        return;
    }

    if is_machine_protocol_path(&req.target) {
        if let Some(upstream) = &cfg.api_origin {
            if match_route_policy(&req.target).is_some() {
                let proxied = forward_api_request_with_mcp(upstream, &to_forward_req(&req), Some(&req.mcp));
                let mut headers = proxied.extra_headers;
                headers.push(("Cache-Control".into(), "no-store".into()));
                let _ = write_response(stream, proxied.status, &proxied.content_type, &headers, &proxied.body);
                return;
            }
        }
        let _ = write_response(
            stream,
            404,
            "application/json; charset=utf-8",
            &[("Cache-Control".into(), "no-store".into())],
            br#"{"error":"not_found"}"#,
        );
        return;
    }

    if req.target.starts_with("/api/") {
        if req.method == "GET" && is_term_ws_path(&req.target) && is_websocket_upgrade(req.upgrade.as_deref()) {
            if let Some(upstream) = &cfg.api_origin {
                let _ = tunnel_websocket(stream, upstream, &to_ws_req(&req, None));
                return;
            }
            let _ = write_response(
                stream,
                404,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                br#"{"error":"not_found"}"#,
            );
            return;
        }
        if !skips_browser_csrf(&req.target)
            && is_cross_origin_mutation(
                &req.method,
                req.sec_fetch_site.as_deref(),
                req.origin.as_deref(),
                req.host.as_deref(),
                req.x_forwarded_host.as_deref(),
                req.cookie.as_deref(),
            )
            && !crate::setup_cors::widget_allowed(cfg.api_origin.as_ref(), &to_forward_req(&req))
        {
            let _ = write_response(
                stream,
                403,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                br#"{"error":"cross_origin_blocked"}"#,
            );
            return;
        }
        if is_term_stream_path(&req.target) || is_assistant_stream_path(&req.target) {
            if let Some(upstream) = &cfg.api_origin {
                let _ = stream_sse_request(stream, upstream, &to_sse_req(&req));
                return;
            }
            let _ = write_response(
                stream,
                404,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                br#"{"error":"not_found"}"#,
            );
            return;
        }
        if req.target == ALFA_PEERS {
            if let (Some(handle), Some(upstream)) = (&handlers.peers, cfg.api_origin.as_ref()) {
                let response = handle(upstream, &to_forward_req(&req));
                let _ = write_native_response(stream, response.status, &response.content_type,
                    &[("Cache-Control".into(), "no-store".into())], &response.body);
                return;
            }
        }
        if req_path == crate::service_worker::PATH && req.body.is_empty() && matches!(req.method.as_str(), "GET" | "HEAD") {
            if let Some(reply) = &handlers.worker {
                let body = if req.method == "HEAD" { &[][..] } else { &reply.body[..] };
                let _ = write_native_response_with_len(stream, reply.status, &reply.content_type,
                    &reply.extra_headers, reply.body.len(), body);
                return;
            }
        }
        if handlers.changelog && req_path == crate::changelog::PATH {
            if let Some(reply) = crate::changelog::respond(cfg.api_origin.as_ref(), &to_forward_req(&req)) {
                let _ = write_native_response(stream, reply.status, &reply.content_type, &reply.extra_headers, &reply.body);
                return;
            }
        }
        if req_path == AUTH_ME {
            let answer = handlers.auth_me.as_ref().and_then(|handle| handle(&to_forward_req(&req)));
            if let Some(reply) = answer {
                let _ = write_native_response(stream, reply.status, &reply.content_type, &reply.extra_headers, &reply.body);
                return;
            }
        }
        if try_handle_native_api(stream, cfg, &req) {
            return;
        }
        // Held until Bun has answered, when it makes a thumbnail.
        let mut _slot = None;
        if let Some(files) = handlers.files.as_ref().filter(|_| fs_files::is_file_read(req_path)) {
            let reply = match files.respond(&to_forward_req(&req), req.range.as_deref()) {
                FileAnswer::Reply(reply) => Some(reply),
                FileAnswer::Stream(file) => {
                    let _ = file.send(stream);
                    return;
                }
                FileAnswer::Bun(slot) => {
                    _slot = slot;
                    None
                }
            };
            if let Some(mut reply) = reply {
                if reply.status == 502 {
                    // The proxy's own refusal, written as the proxy writes it below.
                    reply.extra_headers.push(("Cache-Control".into(), "no-store".into()));
                    let _ = write_response(stream, reply.status, &reply.content_type, &reply.extra_headers, &reply.body);
                } else {
                    let _ = write_native_response(stream, reply.status, &reply.content_type, &reply.extra_headers, &reply.body);
                }
                return;
            }
        }
        if let Some(upstream) = &cfg.api_origin {
            if match_route_policy(&req.target).is_some() {
                let proxied = forward_api_request(upstream, &to_forward_req(&req));
                let mut headers = proxied.extra_headers;
                headers.push(("Cache-Control".into(), "no-store".into()));
                let _ = write_response(stream, proxied.status, &proxied.content_type, &headers, &proxied.body);
                return;
            }
        }
        let _ = write_response(
            stream,
            404,
            "application/json; charset=utf-8",
            &[("Cache-Control".into(), "no-store".into())],
            br#"{"error":"not_found"}"#,
        );
        return;
    }

    // Browser consent page for MCP OAuth. It is a cockpit route (session cookie, no
    // Authorization header) but it does not live under /api/, so it needs its own
    // forward. Asset serving reserves /oauth and would 404 it.
    if is_oauth_consent_path(&req.target) {
        if is_cross_origin_mutation(
            &req.method,
            req.sec_fetch_site.as_deref(),
            req.origin.as_deref(),
            req.host.as_deref(),
            req.x_forwarded_host.as_deref(),
            req.cookie.as_deref(),
        ) {
            let _ = write_response(
                stream,
                403,
                "application/json; charset=utf-8",
                &[("Cache-Control".into(), "no-store".into())],
                br#"{"error":"cross_origin_blocked"}"#,
            );
            return;
        }
        if let Some(upstream) = &cfg.api_origin {
            let proxied = forward_api_request(upstream, &to_forward_req(&req));
            let mut headers = proxied.extra_headers;
            headers.push(("Cache-Control".into(), "no-store".into()));
            let _ = write_response(stream, proxied.status, &proxied.content_type, &headers, &proxied.body);
            return;
        }
        let _ = write_response(
            stream,
            404,
            "application/json; charset=utf-8",
            &[("Cache-Control".into(), "no-store".into())],
            br#"{"error":"not_found"}"#,
        );
        return;
    }

    // Integration setup documents are Bun routes, not the static shell. A fresh
    // load of /integrations must reach app/integrations/route.ts.
    if is_integration_document(&req.target) && (req.method == "GET" || req.method == "HEAD") {
        if let Some(upstream) = &cfg.api_origin {
            if match_route_policy(&req.target).is_some() {
                let proxied = forward_api_request(upstream, &to_forward_req(&req));
                let mut headers = proxied.extra_headers;
                headers.push(("Cache-Control".into(), "no-store".into()));
                let _ = write_response(stream, proxied.status, &proxied.content_type, &headers, &proxied.body);
                return;
            }
        }
        let _ = write_response(
            stream,
            404,
            "application/json; charset=utf-8",
            &[("Cache-Control".into(), "no-store".into())],
            br#"{"error":"not_found"}"#,
        );
        return;
    }

    if req.method != "GET" && req.method != "HEAD" {
        let _ = write_native_response(
            stream,
            405,
            "text/plain; charset=utf-8",
            &[("Allow".into(), "GET, HEAD".into())],
            b"method not allowed",
        );
        return;
    }

    let resolved = match cfg.assets.resolve(&req.target) {
        Err(AssetError::NotFound) if is_document_navigation(&req) => cfg.assets.resolve_index(),
        other => other,
    };
    match resolved {
        Ok(asset) if asset.is_html => {
            let Ok(bytes) = fs::read(&asset.path) else {
                let _ = write_native_response(stream, 500, "text/plain; charset=utf-8", &[], b"read error");
                return;
            };
            // HEAD must report the length after nonce injection.
            let nonce = generate_nonce();
            let headers = [
                ("Content-Security-Policy".into(), shell_csp(&nonce, &cfg.managed_hosts)),
                ("X-Nonce".into(), nonce.clone()),
                ("Cache-Control".into(), "no-store".into()),
            ];
            let body = inject_script_nonces(&String::from_utf8_lossy(&bytes), &nonce);
            let payload: &[u8] = if req.method == "HEAD" { &[] } else { body.as_bytes() };
            let _ = write_native_response_with_len(stream, 200, asset.content_type, &headers, body.len(), payload);
        }
        Ok(asset) => {
            let _ = serve_file(&cfg.assets, stream, &req, &asset);
        }
        Err(AssetError::BadPath) => {
            let _ = write_native_response(stream, 400, "text/plain; charset=utf-8", &[], b"invalid path");
        }
        Err(AssetError::ReservedPath | AssetError::NotFound) => {
            let _ = write_native_response(stream, 404, "text/plain; charset=utf-8", &[], b"not found");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::origin::parse_loopback_origin;
    use std::io::{Read, Write};
    use std::net::Shutdown;
    use std::time::{SystemTime, UNIX_EPOCH};

    #[test]
    fn enforces_nonce_csp_csrf_403_and_payload_413() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r2a-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html><script>ok()</script></html>").unwrap();

        let assets = AssetRoot::open(&dir).unwrap();
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin: None,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let mut c1 = TcpStream::connect(srv.addr()).unwrap();
        c1.write_all(b"GET / HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut resp = String::new();
        c1.read_to_string(&mut resp).unwrap();
        assert!(resp.starts_with("HTTP/1.1 200 OK"));
        let nonce = resp.lines().find(|l| l.starts_with("X-Nonce: ")).unwrap().trim_start_matches("X-Nonce: ").trim();
        assert!(resp.contains(&format!("<script nonce=\"{nonce}\">ok()</script>")));

        // Cross-origin POST must fail with 403 cross_origin_blocked.
        let mut c2 = TcpStream::connect(srv.addr()).unwrap();
        c2.write_all(b"POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").unwrap();
        let mut resp2 = String::new();
        c2.read_to_string(&mut resp2).unwrap();
        assert!(resp2.starts_with("HTTP/1.1 403 Forbidden"));
        assert!(resp2.contains("cross_origin_blocked"));

        // Oversized Content-Length (>16 KiB on /api/auth/login) must fail with 413 even when global limit is 1 MiB.
        for len in [16_385, 999_999] {
            let mut c3 = TcpStream::connect(srv.addr()).unwrap();
            let req = format!(
                "POST /api/auth/login HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: {len}\r\n\r\n"
            );
            c3.write_all(req.as_bytes()).unwrap();
            let mut resp3 = String::new();
            c3.read_to_string(&mut resp3).unwrap();
            assert!(resp3.starts_with("HTTP/1.1 413 Payload Too Large"), "len={len}: {resp3}");
            assert!(resp3.contains("request_too_large"));
        }

        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn native_cockpit_document_static_pwa_and_errors_carry_default_policy() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-policy-{nanos}"));
        fs::create_dir_all(dir.join("_app/immutable/chunks")).unwrap();
        fs::write(dir.join("index.html"), "<html><script>ok()</script></html>").unwrap();
        fs::write(dir.join("_app/immutable/chunks/app.abc123.js"), "console.log(1)").unwrap();
        fs::write(dir.join("apple-touch-icon.png"), "fixture-icon").unwrap();
        fs::write(dir.join("manifest.webmanifest"), r#"{"name":"Fixture"}"#).unwrap();

        let assets = AssetRoot::open(&dir).unwrap();
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin: None,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |method: &str, path: &str, extra: &str| {
            let mut client = TcpStream::connect(srv.addr()).unwrap();
            client.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            let request = format!("{} {} HTTP/1.1\r\nHost: 127.0.0.1\r\n{}\r\n", method, path, extra);
            client.write_all(request.as_bytes()).unwrap();
            let mut response = String::new();
            client.read_to_string(&mut response).unwrap();
            response
        };
        fn assert_policy(response: &str, status: u16) -> (&str, &str) {
            assert!(response.starts_with(&format!("HTTP/1.1 {status} ")));
            let (head, body) = response.split_once("\r\n\r\n").unwrap();
            let fields: Vec<_> = head
                .split("\r\n")
                .filter(|line| line.to_ascii_lowercase().starts_with("permissions-policy:"))
                .collect();
            let expected = format!("Permissions-Policy: {}", crate::http::COCKPIT_PERMISSIONS_POLICY);
            assert_eq!(fields, [expected.as_str()]);
            (head, body)
        }
        let health = send("GET", "/healthz", "");
        assert!(assert_policy(&health, 200).1.contains("mso-shell-host"));
        let head_health = send("HEAD", "/healthz", "");
        assert!(assert_policy(&head_health, 200).1.is_empty());
        let method_error = send("POST", "/", "Content-Length: 0\r\n");
        assert!(assert_policy(&method_error, 405).0.contains("Allow: GET, HEAD"));
        let root = send("GET", "/", "");
        let (head, body) = assert_policy(&root, 200);
        assert!(head.contains("Content-Security-Policy:"));
        assert!(head.contains("Cache-Control: no-store"));
        assert!(body.starts_with("<html>"));
        let root_head = send("HEAD", "/", "");
        assert!(assert_policy(&root_head, 200).1.is_empty());

        let chunk_path = "/_app/immutable/chunks/app.abc123.js";
        let chunk = send("GET", chunk_path, "");
        let (head, body) = assert_policy(&chunk, 200);
        assert_eq!(body, "console.log(1)");
        assert!(head.contains("Cache-Control: public, max-age=31536000, immutable"));
        let etag = head.lines().find_map(|line| line.strip_prefix("ETag: ")).unwrap();
        let not_modified = send("GET", chunk_path, &format!("If-None-Match: {etag}\r\n"));
        assert!(assert_policy(&not_modified, 304).1.is_empty());
        let partial = send("GET", chunk_path, "Range: bytes=0-3\r\n");
        let (head, body) = assert_policy(&partial, 206);
        assert!(head.contains("Content-Range: bytes 0-3/14"));
        assert_eq!(body, "cons");
        let invalid_range = send("GET", chunk_path, "Range: bytes=99-100\r\n");
        assert!(assert_policy(&invalid_range, 416).1.is_empty());
        let chunk_head = send("HEAD", chunk_path, "");
        let (head, body) = assert_policy(&chunk_head, 200);
        assert!(head.contains("Content-Length: 14"));
        assert!(body.is_empty());

        for (path, fixture) in [
            ("/apple-touch-icon.png", "fixture-icon"),
            ("/manifest.webmanifest", r#"{"name":"Fixture"}"#),
        ] {
            let response = send("GET", path, "");
            let (head, body) = assert_policy(&response, 200);
            assert!(head.contains("Cache-Control: public, max-age=300, must-revalidate"));
            assert_eq!(body, fixture);
        }
        for path in ["/robots.txt", "/sitemap.xml", "/_app/immutable/chunks/missing.js"] {
            let response = send("GET", path, "Accept: */*\r\n");
            let (_, body) = assert_policy(&response, 404);
            assert_eq!(body, "not found");
        }
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_split_origin_machine_protocols_and_websocket_tunnels() {
        let _guard = crate::ws::WS_TEST_LOCK.lock().unwrap_or_else(|e| e.into_inner());
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r2b-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            // 1. Managed app HTTP GET
            let (mut s1, _) = up_listener.accept().unwrap();
            let n1 = s1.read(&mut buf).unwrap();
            let r1 = String::from_utf8_lossy(&buf[..n1]);
            assert!(r1.starts_with("GET /api/v1/managed-apps/hermes/proxy/chat?ok=1 HTTP/1.1"));
            assert!(r1.contains("x-os-managed-app-host: hermes\r\n"));
            s1.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/html\r\nContent-Security-Policy: frame-ancestors https://mso.example.com\r\n\r\n<p>hermes</p>").unwrap();
            drop(s1);

            // 2. Machine protocol POST /mcp (CSRF-exempt, Authorization forwarded, forged app header stripped)
            let (mut s2, _) = up_listener.accept().unwrap();
            let n2 = s2.read(&mut buf).unwrap();
            let r2 = String::from_utf8_lossy(&buf[..n2]);
            assert!(r2.starts_with("POST /mcp HTTP/1.1"));
            assert!(r2.contains("Authorization: Bearer tok-mcp\r\n"));
            assert!(!r2.contains("x-os-managed-app-host"));
            s2.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"jsonrpc\":\"2.0\"}").unwrap();
            drop(s2);

            // 3. Cockpit /api/v1/term/s1 WebSocket upgrade (no forged x-os-managed-app-host)
            let (mut s3, _) = up_listener.accept().unwrap();
            let n3 = s3.read(&mut buf).unwrap();
            let r3 = String::from_utf8_lossy(&buf[..n3]);
            assert!(r3.starts_with("GET /api/v1/term/s1 HTTP/1.1"));
            assert!(!r3.contains("x-os-managed-app-host"));
            s3.write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n").unwrap();
            while let Ok(m) = s3.read(&mut buf) {
                if m == 0 { break; }
                s3.write_all(&buf[..m]).unwrap();
            }
            drop(s3);

            // 4. Managed app WebSocket upgrade (stamps x-os-managed-app-host: hermes)
            let (mut s4, _) = up_listener.accept().unwrap();
            let n4 = s4.read(&mut buf).unwrap();
            let r4 = String::from_utf8_lossy(&buf[..n4]);
            assert!(r4.starts_with("GET /ws?ticket=abc HTTP/1.1"));
            assert!(r4.contains("x-os-managed-app-host: hermes\r\n"));
            s4.write_all(b"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n").unwrap();
            while let Ok(m) = s4.read(&mut buf) {
                if m == 0 { break; }
                s4.write_all(&buf[..m]).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::from_template(Some("{id}.mso.example.com")),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unclaimed subdomain returns 404 plain text
        let r_unclaimed = send("GET / HTTP/1.1\r\nHost: staging.mso.example.com\r\n\r\n");
        assert!(r_unclaimed.starts_with("HTTP/1.1 404 Not Found"));
        assert!(r_unclaimed.contains("text/plain"));

        // Managed app blocks /_next/* with 404 and cross-origin POST with 403
        assert!(send("GET /_next/static/app.js HTTP/1.1\r\nHost: hermes.mso.example.com\r\n\r\n").starts_with("HTTP/1.1 404"));
        assert!(send("POST /api/chat HTTP/1.1\r\nHost: hermes.mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403"));

        // Managed app GET forwards rewritten path and omits X-Frame-Options: DENY
        let r_app = send("GET /chat/?ok=1 HTTP/1.1\r\nHost: hermes.mso.example.com\r\n\r\n");
        assert!(r_app.starts_with("HTTP/1.1 200 OK"));
        assert!(!r_app.contains("X-Frame-Options: DENY"));
        assert!(!r_app.to_ascii_lowercase().contains("permissions-policy:"));
        assert!(r_app.contains("<p>hermes</p>"));

        // Cockpit /mcp is CSRF-exempt, forwards Authorization, strips forged app-host header
        let r_mcp = send("POST /mcp HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nAuthorization: Bearer tok-mcp\r\nx-os-managed-app-host: hermes\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_mcp.starts_with("HTTP/1.1 200 OK"));
        assert!(r_mcp.contains("jsonrpc"));

        // Cockpit /api/v1/term/s1 WebSocket upgrade echoes payload
        let mut ws = TcpStream::connect(srv.addr()).unwrap();
        ws.write_all(b"GET /api/v1/term/s1 HTTP/1.1\r\nHost: mso.example.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\nSec-WebSocket-Version: 13\r\nx-os-managed-app-host: hermes\r\n\r\necho-me").unwrap();
        ws.shutdown(Shutdown::Write).unwrap();
        let mut ws_resp = Vec::new();
        ws.read_to_end(&mut ws_resp).unwrap();
        drop(ws);
        let ws_text = String::from_utf8_lossy(&ws_resp);
        assert!(ws_text.starts_with("HTTP/1.1 101 Switching Protocols"));
        assert!(ws_text.ends_with("echo-me"));

        // Managed app WebSocket upgrade echoes payload with stamped x-os-managed-app-host
        let mut mws = TcpStream::connect(srv.addr()).unwrap();
        mws.write_all(b"GET /ws?ticket=abc HTTP/1.1\r\nHost: hermes.mso.example.com\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: AAAAAAAAAAAAAAAAAAAAAA==\r\nSec-WebSocket-Version: 13\r\n\r\napp-ws").unwrap();
        mws.shutdown(Shutdown::Write).unwrap();
        let mut mws_resp = Vec::new();
        mws.read_to_end(&mut mws_resp).unwrap();
        drop(mws);
        let mws_text = String::from_utf8_lossy(&mws_resp);
        assert!(mws_text.starts_with("HTTP/1.1 101 Switching Protocols"));
        assert!(mws_text.ends_with("app-ws"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn streams_terminal_sse_incrementally_chunked_and_unchunked() {
        use std::sync::mpsc;

        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-sse-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let (tx_c1, rx_c1) = mpsc::channel::<()>();
        let (tx_c2, rx_c2) = mpsc::channel::<()>();
        let (tx_r1, rx_r1) = mpsc::channel::<()>();
        let (tx_r2, rx_r2) = mpsc::channel::<()>();

        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            // 1. Chunked SSE stream with barrier after each event before EOF
            let (mut s1, _) = up_listener.accept().unwrap();
            let n1 = s1.read(&mut buf).unwrap();
            let r1 = String::from_utf8_lossy(&buf[..n1]);
            assert!(r1.starts_with("GET /api/v1/term/stream?id=pty-1 HTTP/1.1"));
            assert!(r1.contains("Accept: text/event-stream\r\n"));
            assert!(r1.contains("Cookie: session=ok\r\n"));
            assert!(r1.contains("Last-Event-ID: 42\r\n"));
            assert!(r1.contains("Connection: close\r\n"));
            let ev1 = b"id: 1\nevent: data\ndata: first\n\n";
            let ev2 = b"id: 2\nevent: data\ndata: second\n\n";
            s1.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
            s1.write_all(format!("{:x}\r\n", ev1.len()).as_bytes()).unwrap();
            s1.write_all(ev1).unwrap();
            s1.write_all(b"\r\n").unwrap();
            s1.flush().unwrap();
            rx_c1.recv_timeout(Duration::from_secs(5)).expect("client must receive chunked event 1 before event 2");
            // Split event 2 across two writes to prove incremental chunked decoding
            s1.write_all(format!("{:x}\r\n", ev2.len()).as_bytes()).unwrap();
            s1.write_all(&ev2[..10]).unwrap();
            s1.flush().unwrap();
            s1.write_all(&ev2[10..]).unwrap();
            s1.write_all(b"\r\n").unwrap();
            s1.flush().unwrap();
            rx_c2.recv_timeout(Duration::from_secs(5)).expect("client must receive chunked event 2 before EOF");
            s1.write_all(b"0\r\n\r\n").unwrap();
            s1.flush().unwrap();
            drop(s1);

            // 2. Non-chunked SSE stream with barrier after each event before EOF
            let (mut s2, _) = up_listener.accept().unwrap();
            let n2 = s2.read(&mut buf).unwrap();
            let r2 = String::from_utf8_lossy(&buf[..n2]);
            assert!(r2.starts_with("GET /api/v1/term/stream?id=pty-2 HTTP/1.1"));
            s2.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n").unwrap();
            s2.write_all(ev1).unwrap();
            s2.flush().unwrap();
            rx_r1.recv_timeout(Duration::from_secs(5)).expect("client must receive raw event 1 before event 2");
            s2.write_all(ev2).unwrap();
            s2.flush().unwrap();
            rx_r2.recv_timeout(Duration::from_secs(5)).expect("client must receive raw event 2 before EOF");
            drop(s2);

            // 3. Upstream 401 JSON error on /api/v1/term/stream
            let (mut s3, _) = up_listener.accept().unwrap();
            let _ = s3.read(&mut buf).unwrap();
            s3.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\n\r\n{\"error\":\"unauthorized\"}").unwrap();
            drop(s3);
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let read_until = |sock: &mut TcpStream, acc: &mut String, needle: &str| {
            let mut b = [0u8; 512];
            while !acc.contains(needle) {
                let n = sock.read(&mut b).expect("expected incremental SSE bytes before timeout");
                assert!(n > 0, "unexpected EOF waiting for {needle:?}, got: {acc:?}");
                acc.push_str(&String::from_utf8_lossy(&b[..n]));
            }
        };

        // Case 1: Chunked SSE
        let mut c1 = TcpStream::connect(srv.addr()).unwrap();
        c1.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        c1.write_all(b"GET /api/v1/term/stream?id=pty-1 HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=ok\r\nLast-Event-ID: 42\r\n\r\n").unwrap();
        let mut out1 = String::new();
        read_until(&mut c1, &mut out1, "data: first\n\n");
        assert!(out1.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(out1.contains("Content-Type: text/event-stream; charset=utf-8\r\n"));
        assert!(out1.contains("Cache-Control: no-cache, no-store\r\n"));
        assert!(out1.contains("X-Content-Type-Options: nosniff\r\n"));
        assert!(out1.contains("Connection: close\r\n"));
        tx_c1.send(()).unwrap();
        read_until(&mut c1, &mut out1, "data: second\n\n");
        tx_c2.send(()).unwrap();
        let mut tail1 = String::new();
        c1.read_to_string(&mut tail1).unwrap();
        assert!(tail1.is_empty(), "expected clean EOF after 0-chunk, got: {tail1:?}");

        // Case 2: Non-chunked SSE
        let mut c2 = TcpStream::connect(srv.addr()).unwrap();
        c2.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        c2.write_all(b"GET /api/v1/term/stream?id=pty-2 HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=ok\r\n\r\n").unwrap();
        let mut out2 = String::new();
        read_until(&mut c2, &mut out2, "data: first\n\n");
        tx_r1.send(()).unwrap();
        read_until(&mut c2, &mut out2, "data: second\n\n");
        tx_r2.send(()).unwrap();
        let mut tail2 = String::new();
        c2.read_to_string(&mut tail2).unwrap();
        assert!(tail2.is_empty());

        // Case 3: Upstream 401 JSON relays cleanly
        let mut c3 = TcpStream::connect(srv.addr()).unwrap();
        c3.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        c3.write_all(b"GET /api/v1/term/stream?id=pty-3 HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        let mut out3 = String::new();
        c3.read_to_string(&mut out3).unwrap();
        assert!(out3.starts_with("HTTP/1.1 401 Unauthorized"));
        assert!(out3.contains(r#"{"error":"unauthorized"}"#));

        // Case 4: Non-GET on /api/v1/term/stream returns 405 + Allow: GET (same-origin) and 403 (cross-site)
        let mut c4 = TcpStream::connect(srv.addr()).unwrap();
        c4.write_all(b"POST /api/v1/term/stream HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 0\r\n\r\n").unwrap();
        let mut out4 = String::new();
        c4.read_to_string(&mut out4).unwrap();
        assert!(out4.starts_with("HTTP/1.1 405 Method Not Allowed"));
        assert!(out4.contains("Allow: GET\r\n"));

        let mut c5 = TcpStream::connect(srv.addr()).unwrap();
        c5.write_all(b"POST /api/v1/term/stream HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 0\r\n\r\n").unwrap();
        let mut out5 = String::new();
        c5.read_to_string(&mut out5).unwrap();
        assert!(out5.starts_with("HTTP/1.1 403 Forbidden"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_increment_3b_routes_csrf_and_unlisted_exec_run() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-3b-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            // 1. DELETE /api/v1/fs/delete
            let (mut s1, _) = up_listener.accept().unwrap();
            let n1 = s1.read(&mut buf).unwrap();
            let r1 = String::from_utf8_lossy(&buf[..n1]);
            assert!(r1.starts_with("DELETE /api/v1/fs/delete HTTP/1.1"));
            assert!(r1.contains(r#"{"path":"tmp/a.txt"}"#));
            s1.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}").unwrap();
            drop(s1);

            // 2. GET /api/v1/sys/services
            let (mut s2, _) = up_listener.accept().unwrap();
            let n2 = s2.read(&mut buf).unwrap();
            let r2 = String::from_utf8_lossy(&buf[..n2]);
            assert!(r2.starts_with("GET /api/v1/sys/services HTTP/1.1"));
            s2.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"services\":[]}").unwrap();
            drop(s2);

            // 3. POST /api/v1/sys/services
            let (mut s3, _) = up_listener.accept().unwrap();
            let n3 = s3.read(&mut buf).unwrap();
            let r3 = String::from_utf8_lossy(&buf[..n3]);
            assert!(r3.starts_with("POST /api/v1/sys/services HTTP/1.1"));
            assert!(r3.contains(r#"{"action":"restart"}"#));
            s3.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"ok\":true}").unwrap();
            drop(s3);
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // /api/v1/fs/delete: CSRF-blocked cross-origin, 405 on GET, 200 on same-origin DELETE
        assert!(send("DELETE /api/v1/fs/delete HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 20\r\n\r\n{\"path\":\"tmp/a.txt\"}").starts_with("HTTP/1.1 403 Forbidden"));
        let del_get = send("GET /api/v1/fs/delete HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(del_get.starts_with("HTTP/1.1 405 Method Not Allowed") && del_get.contains("Allow: DELETE\r\n"));
        let del_ok = send("DELETE /api/v1/fs/delete HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 20\r\n\r\n{\"path\":\"tmp/a.txt\"}");
        assert!(del_ok.starts_with("HTTP/1.1 200 OK") && del_ok.contains(r#"{"ok":true}"#));

        // /api/v1/sys/services: GET allowed, POST CSRF-blocked cross-origin, 405 on DELETE, 200 on same-origin POST
        let svc_get = send("GET /api/v1/sys/services HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(svc_get.starts_with("HTTP/1.1 200 OK") && svc_get.contains(r#"{"services":[]}"#));
        assert!(send("POST /api/v1/sys/services HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 20\r\n\r\n{\"action\":\"restart\"}").starts_with("HTTP/1.1 403 Forbidden"));
        let svc_del = send("DELETE /api/v1/sys/services HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(svc_del.starts_with("HTTP/1.1 405 Method Not Allowed") && svc_del.contains("Allow: GET, POST\r\n"));
        let svc_post = send("POST /api/v1/sys/services HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 20\r\n\r\n{\"action\":\"restart\"}");
        assert!(svc_post.starts_with("HTTP/1.1 200 OK") && svc_post.contains(r#"{"ok":true}"#));

        // /api/v1/exec/run MUST remain unlisted (404)
        let exec_post = send("POST /api/v1/exec/run HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(exec_post.starts_with("HTTP/1.1 404 Not Found") && exec_post.contains("not_found"));
        let exec_get = send("GET /api/v1/exec/run HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(exec_get.starts_with("HTTP/1.1 404 Not Found"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn sse_rejects_non_loopback_or_https_upstream_and_matches_exact_path() {
        use crate::sse::SseOutcome;

        assert!(is_term_stream_path("/api/v1/term/stream"));
        assert!(is_term_stream_path("/api/v1/term/stream?id=abc"));
        assert!(!is_term_stream_path("/api/v1/term/stream/extra"));
        assert!(!is_term_stream_path("/api/v1/term/open"));

        assert!(is_assistant_stream_path("/api/assistant"));
        assert!(is_assistant_stream_path("/api/assistant?mode=fast"));
        assert!(!is_assistant_stream_path("/api/assistant/extra"));
        assert!(!is_assistant_stream_path("/api/assistant2"));

        let bad_origins = [
            HostOrigin { scheme: "https".into(), host: "127.0.0.1".into(), port: 8443 },
            HostOrigin { scheme: "http".into(), host: "10.0.0.5".into(), port: 4005 },
        ];
        for bad in bad_origins {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = l.local_addr().unwrap();
            let h = thread::spawn(move || {
                let (mut s, _) = l.accept().unwrap();
                stream_sse_request(&mut s, &bad, &SseRequest {
                    method: "GET",
                    target: "/api/v1/term/stream?id=1",
                    host: Some("127.0.0.1"),
                    cookie: None,
                    last_event_id: None,
                    content_type: None,
                    origin: None,
                    sec_fetch_site: None,
                    body: &[],
                })
            });
            let mut c = TcpStream::connect(addr).unwrap();
            let mut resp = String::new();
            c.read_to_string(&mut resp).unwrap();
            assert!(resp.starts_with("HTTP/1.1 502 Bad Gateway"));
            assert_eq!(h.join().unwrap(), SseOutcome::Rejected(502));
        }

        // Direct sse.rs body-limit defense in depth (>256 KiB => 413) and unlisted path => 404
        let ok_origin = HostOrigin { scheme: "http".into(), host: "127.0.0.1".into(), port: 4005 };
        {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = l.local_addr().unwrap();
            let orig = ok_origin.clone();
            let h = thread::spawn(move || {
                let (mut s, _) = l.accept().unwrap();
                let big = vec![b'a'; ASSISTANT_MAX_BODY_BYTES + 1];
                stream_sse_request(&mut s, &orig, &SseRequest {
                    method: "POST",
                    target: "/api/assistant",
                    host: Some("127.0.0.1"),
                    cookie: None,
                    last_event_id: None,
                    content_type: Some("application/json"),
                    origin: None,
                    sec_fetch_site: Some("same-origin"),
                    body: &big,
                })
            });
            let mut c = TcpStream::connect(addr).unwrap();
            let mut resp = String::new();
            c.read_to_string(&mut resp).unwrap();
            assert!(resp.starts_with("HTTP/1.1 413 Payload Too Large"));
            assert_eq!(h.join().unwrap(), SseOutcome::Rejected(413));
        }
        {
            let l = TcpListener::bind("127.0.0.1:0").unwrap();
            let addr = l.local_addr().unwrap();
            let h = thread::spawn(move || {
                let (mut s, _) = l.accept().unwrap();
                stream_sse_request(&mut s, &ok_origin, &SseRequest {
                    method: "GET",
                    target: "/api/config",
                    host: Some("127.0.0.1"),
                    cookie: None,
                    last_event_id: None,
                    content_type: None,
                    origin: None,
                    sec_fetch_site: None,
                    body: &[],
                })
            });
            let mut c = TcpStream::connect(addr).unwrap();
            let mut resp = String::new();
            c.read_to_string(&mut resp).unwrap();
            assert!(resp.starts_with("HTTP/1.1 404 Not Found"));
            assert_eq!(h.join().unwrap(), SseOutcome::Rejected(404));
        }
    }

    #[test]
    fn streams_assistant_post_sse_incrementally_and_enforces_csrf_and_limits() {
        use std::sync::mpsc;

        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-assistant-sse-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let (tx_ev1, rx_ev1) = mpsc::channel::<()>();
        let (tx_ev2, rx_ev2) = mpsc::channel::<()>();

        let req_body = r#"{"messages":[{"role":"user","text":"hello alfa"}]}"#;
        let expected_body = req_body.to_string();

        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            // 1. Streaming POST /api/assistant (chunked SSE with incremental barrier)
            let (mut s1, _) = up_listener.accept().unwrap();
            let mut got = Vec::new();
            loop {
                let n = s1.read(&mut buf).unwrap();
                assert!(n > 0);
                got.extend_from_slice(&buf[..n]);
                if let Some(sep) = got.windows(4).position(|w| w == b"\r\n\r\n") {
                    if got.len() >= sep + 4 + expected_body.len() {
                        break;
                    }
                }
            }
            let raw_req = String::from_utf8_lossy(&got);
            assert!(raw_req.starts_with("POST /api/assistant HTTP/1.1\r\n"), "got: {raw_req}");
            assert!(raw_req.contains("Host: 127.0.0.1\r\n"));
            assert!(raw_req.contains("Cookie: session=tok-alfa\r\n"));
            assert!(raw_req.contains("Content-Type: application/json\r\n"));
            assert!(raw_req.contains(&format!("Content-Length: {}\r\n", expected_body.len())));
            assert!(raw_req.contains("Origin: http://127.0.0.1\r\n"));
            assert!(raw_req.contains("Sec-Fetch-Site: same-origin\r\n"));
            assert!(raw_req.contains("Accept: text/event-stream\r\n"));
            assert!(raw_req.ends_with(&expected_body), "body mismatch: {raw_req}");

            let ev1 = b"event: delta\ndata: \"hello \"\n\n";
            let ev2 = b"event: done\ndata: {\"stopReason\":\"stop\"}\n\n";
            s1.write_all(b"HTTP/1.1 200 OK\r\nContent-Type: text/event-stream; charset=utf-8\r\nTransfer-Encoding: chunked\r\n\r\n").unwrap();
            s1.write_all(format!("{:x}\r\n", ev1.len()).as_bytes()).unwrap();
            s1.write_all(ev1).unwrap();
            s1.write_all(b"\r\n").unwrap();
            s1.flush().unwrap();
            rx_ev1.recv_timeout(Duration::from_secs(5)).expect("client must receive assistant event 1 before upstream closes");
            s1.write_all(format!("{:x}\r\n", ev2.len()).as_bytes()).unwrap();
            s1.write_all(ev2).unwrap();
            s1.write_all(b"\r\n").unwrap();
            s1.flush().unwrap();
            rx_ev2.recv_timeout(Duration::from_secs(5)).expect("client must receive assistant event 2 before EOF");
            s1.write_all(b"0\r\n\r\n").unwrap();
            s1.flush().unwrap();
            drop(s1);

            let drain_post = |sock: &mut TcpStream, body_len: usize| {
                let mut got = Vec::new();
                let mut tmp = [0u8; 4096];
                loop {
                    let n = sock.read(&mut tmp).unwrap();
                    if n == 0 {
                        break;
                    }
                    got.extend_from_slice(&tmp[..n]);
                    if let Some(sep) = got.windows(4).position(|w| w == b"\r\n\r\n") {
                        if got.len() >= sep + 4 + body_len {
                            break;
                        }
                    }
                }
            };

            // 2. Upstream 401 JSON error on POST /api/assistant
            let (mut s2, _) = up_listener.accept().unwrap();
            drain_post(&mut s2, 2);
            s2.write_all(b"HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\n\r\n{\"error\":\"unauthorized\"}").unwrap();
            drop(s2);

            // 3. Upstream 400 JSON error on POST /api/assistant
            let (mut s3, _) = up_listener.accept().unwrap();
            drain_post(&mut s3, 2);
            s3.write_all(b"HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\n\r\n{\"error\":\"empty\"}").unwrap();
            drop(s3);
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let read_until = |sock: &mut TcpStream, acc: &mut String, needle: &str| {
            let mut b = [0u8; 512];
            while !acc.contains(needle) {
                let n = sock.read(&mut b).expect("expected incremental assistant SSE bytes");
                assert!(n > 0, "unexpected EOF waiting for {needle:?}, got: {acc:?}");
                acc.push_str(&String::from_utf8_lossy(&b[..n]));
            }
        };

        // 1. Streaming POST /api/assistant delivers event 1 before upstream sends event 2 or closes
        let mut c1 = TcpStream::connect(srv.addr()).unwrap();
        c1.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
        let req1 = format!(
            "POST /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=tok-alfa\r\nOrigin: http://127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
            req_body.len(),
            req_body
        );
        c1.write_all(req1.as_bytes()).unwrap();
        let mut out1 = String::new();
        read_until(&mut c1, &mut out1, "event: delta\ndata: \"hello \"\n\n");
        assert!(out1.starts_with("HTTP/1.1 200 OK\r\n"));
        assert!(out1.contains("Content-Type: text/event-stream; charset=utf-8\r\n"));
        assert!(out1.contains("X-Accel-Buffering: no\r\n"));
        tx_ev1.send(()).unwrap();
        read_until(&mut c1, &mut out1, "event: done\ndata: {\"stopReason\":\"stop\"}\n\n");
        tx_ev2.send(()).unwrap();
        let mut tail = String::new();
        c1.read_to_string(&mut tail).unwrap();
        assert!(tail.is_empty());

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // 2. Non-200 JSON responses relay cleanly (401 and 400)
        let r401 = send("POST /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r401.starts_with("HTTP/1.1 401 Unauthorized") && r401.contains(r#"{"error":"unauthorized"}"#));
        let r400 = send("POST /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r400.starts_with("HTTP/1.1 400 Bad Request") && r400.contains(r#"{"error":"empty"}"#));

        // 3. Method enforcement: GET /api/assistant => 405 + Allow: POST
        let r405 = send("GET /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r405.starts_with("HTTP/1.1 405 Method Not Allowed") && r405.contains("Allow: POST\r\n"));

        // 4. CSRF depth-2 enforcement: cross-site POST => 403
        let r403 = send("POST /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r403.starts_with("HTTP/1.1 403 Forbidden") && r403.contains("cross_origin_blocked"));

        // 5. Payload limit enforcement: >256 KiB => 413
        let r413 = send(&format!(
            "POST /api/assistant HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n",
            ASSISTANT_MAX_BODY_BYTES + 1
        ));
        assert!(r413.starts_with("HTTP/1.1 413 Payload Too Large") && r413.contains("request_too_large"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_stage_r3b_routes_methods_csrf_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3b-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/config HTTP/1.1", r#"{"provider":"openai"}"#),
                ("GET /api/prefs HTTP/1.1", r#"{"theme":"dark"}"#),
                ("POST /api/prefs HTTP/1.1", r#"{"saved":true}"#),
                ("GET /api/models HTTP/1.1", r#"{"models":[]}"#),
                ("GET /api/threads HTTP/1.1", r#"{"threads":[]}"#),
                ("POST /api/threads HTTP/1.1", r#"{"id":"t1"}"#),
                ("PATCH /api/threads HTTP/1.1", r#"{"id":"t1","title":"renamed"}"#),
                ("DELETE /api/threads?id=t1 HTTP/1.1", r#"{"deleted":true}"#),
                ("GET /api/v1/managed-apps HTTP/1.1", r#"{"apps":[]}"#),
                ("GET /api/v1/sys/packages HTTP/1.1", r#"{"packages":[]}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // /api/config: GET + POST + DELETE, 64 KiB, owner session in the handler.
        assert!(send("GET /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        assert!(send("POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let config_patch = send("PATCH /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(config_patch.starts_with("HTTP/1.1 405 Method Not Allowed") && config_patch.contains("Allow: GET, POST, DELETE\r\n"));
        assert!(send("POST /api/config HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));

        // /api/prefs: GET + POST (CSRF-protected, <=64 KiB)
        assert!(send("GET /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        assert!(send("POST /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let prefs_del = send("DELETE /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(prefs_del.starts_with("HTTP/1.1 405 Method Not Allowed") && prefs_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(send("POST /api/prefs HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 16\r\n\r\n{\"theme\":\"dark\"}").starts_with("HTTP/1.1 200 OK"));

        // /api/models: GET only
        assert!(send("GET /api/models HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        let models_post = send("POST /api/models HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(models_post.starts_with("HTTP/1.1 405 Method Not Allowed") && models_post.contains("Allow: GET\r\n"));
        assert!(send("POST /api/models HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));

        // /api/threads: GET, POST, PATCH, DELETE (CSRF-protected on mutating)
        assert!(send("GET /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        assert!(send("POST /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("PATCH /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("DELETE /api/threads?id=t1 HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\n\r\n").starts_with("HTTP/1.1 403 Forbidden"));
        let threads_put = send("PUT /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(threads_put.starts_with("HTTP/1.1 405 Method Not Allowed") && threads_put.contains("Allow: GET, POST, PATCH, DELETE\r\n"));
        assert!(send("POST /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 200 OK"));
        assert!(send("PATCH /api/threads HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 200 OK"));
        assert!(send("DELETE /api/threads?id=t1 HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\n\r\n").starts_with("HTTP/1.1 200 OK"));

        // /api/v1/managed-apps: GET only
        assert!(send("GET /api/v1/managed-apps HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        let apps_post = send("POST /api/v1/managed-apps HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(apps_post.starts_with("HTTP/1.1 405 Method Not Allowed") && apps_post.contains("Allow: GET\r\n"));
        assert!(send("POST /api/v1/managed-apps HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));

        // /api/v1/sys/packages: GET only
        assert!(send("GET /api/v1/sys/packages HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 200 OK"));
        let pkg_post = send("POST /api/v1/sys/packages HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(pkg_post.starts_with("HTTP/1.1 405 Method Not Allowed") && pkg_post.contains("Allow: GET\r\n"));
        assert!(send("POST /api/v1/sys/packages HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));

        // /api/v1/exec/run MUST remain strictly unlisted (404)
        assert!(send("GET /api/v1/exec/run HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").starts_with("HTTP/1.1 404 Not Found"));
        assert!(send("POST /api/v1/exec/run HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 404 Not Found"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_stage_r3c_routes_methods_csrf_limits_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3c-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/changelog?limit=20 HTTP/1.1", r#"{"entries":[]}"#),
                ("GET /api/skills?action=list HTTP/1.1", r#"{"skills":[]}"#),
                ("GET /api/memory?scope=global HTTP/1.1", r#"{"items":[]}"#),
                ("DELETE /api/memory?scope=global HTTP/1.1", r#"{"deleted":true}"#),
                ("POST /api/memory?action=upsert HTTP/1.1", r#"{"saved":true}"#),
                ("GET /api/v1/memory-graph?depth=2 HTTP/1.1", r#"{"nodes":[]}"#),
                ("GET /api/v1/workflows?runs=1 HTTP/1.1", r#"{"workflows":[],"runs":[]}"#),
                ("POST /api/v1/workflows?runs=1 HTTP/1.1", r#"{"runId":"wf-1"}"#),
                ("GET /api/v1/integrations?action=list HTTP/1.1", r#"{"integrations":[]}"#),
                ("POST /api/v1/integrations?action=list HTTP/1.1", r#"{"ok":true}"#),
                ("GET /api/v1/channels?action=list HTTP/1.1", r#"{"channels":[]}"#),
                ("POST /api/v1/channels HTTP/1.1", r#"{"ok":true}"#),
                ("GET /api/v1/organization?action=list HTTP/1.1", r#"{"members":[]}"#),
                ("POST /api/v1/organization HTTP/1.1", r#"{"ok":true}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r3c-tok\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unlisted routes MUST return 404 without contacting upstream (tested before valid requests so any upstream hit breaks order)
        for unlisted in [
            "/api/v1/exec/run",
            "/api/v1/editor/exec",
            "/api/changelog/extra",
            "/api/v1/workflows/extra",
        ] {
            let r_get = send(&format!("GET {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 404 Not Found") && r_get.contains("not_found"), "GET {unlisted}: {r_get}");
            let r_post = send(&format!("POST {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 404 Not Found") && r_post.contains("not_found"), "POST {unlisted}: {r_post}");
        }

        // /api/changelog: GET only
        let r = send("GET /api/changelog?limit=20 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"entries":[]}"#));
        assert!(send("POST /api/changelog HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let ch_post = send("POST /api/changelog HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(ch_post.starts_with("HTTP/1.1 405 Method Not Allowed") && ch_post.contains("Allow: GET\r\n"));

        // /api/skills: GET only
        let r = send("GET /api/skills?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"skills":[]}"#));
        assert!(send("POST /api/skills HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let sk_post = send("POST /api/skills HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(sk_post.starts_with("HTTP/1.1 405 Method Not Allowed") && sk_post.contains("Allow: GET\r\n"));

        // /api/memory: GET + POST + DELETE (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/memory?scope=global HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"items":[]}"#));
        assert!(send("POST /api/memory HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("DELETE /api/memory?scope=global HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\n\r\n").starts_with("HTTP/1.1 403 Forbidden"));
        let mem_patch = send("PATCH /api/memory HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(mem_patch.starts_with("HTTP/1.1 405 Method Not Allowed") && mem_patch.contains("Allow: GET, POST, DELETE\r\n"));
        let mem_del = send("DELETE /api/memory?scope=global HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(mem_del.starts_with("HTTP/1.1 200 OK") && mem_del.contains(r#"{"deleted":true}"#));
        assert!(send("POST /api/memory HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/memory?action=upsert HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"saved":true}"#));

        // /api/v1/memory-graph: GET only
        let r = send("GET /api/v1/memory-graph?depth=2 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"nodes":[]}"#));
        assert!(send("POST /api/v1/memory-graph HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let mg_post = send("POST /api/v1/memory-graph HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(mg_post.starts_with("HTTP/1.1 405 Method Not Allowed") && mg_post.contains("Allow: GET\r\n"));

        // /api/v1/workflows: GET + POST (<=262,144 bytes, CSRF-protected)
        let r = send("GET /api/v1/workflows?runs=1 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"workflows":[],"runs":[]}"#));
        assert!(send("POST /api/v1/workflows HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let wf_del = send("DELETE /api/v1/workflows HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(wf_del.starts_with("HTTP/1.1 405 Method Not Allowed") && wf_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/workflows HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 262145\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/workflows?runs=1 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"runId":"wf-1"}"#));

        // /api/v1/integrations: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/integrations?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"integrations":[]}"#));
        assert!(send("POST /api/v1/integrations HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let int_del = send("DELETE /api/v1/integrations HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(int_del.starts_with("HTTP/1.1 405 Method Not Allowed") && int_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/integrations HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/integrations?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"ok":true}"#));

        // /api/v1/channels: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/channels?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"channels":[]}"#));
        assert!(send("POST /api/v1/channels HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let chn_del = send("DELETE /api/v1/channels HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(chn_del.starts_with("HTTP/1.1 405 Method Not Allowed") && chn_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/channels HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/channels HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"ok":true}"#));

        // /api/v1/organization: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/organization?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"members":[]}"#));
        assert!(send("POST /api/v1/organization HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let org_del = send("DELETE /api/v1/organization HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(org_del.starts_with("HTTP/1.1 405 Method Not Allowed") && org_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/organization HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/organization HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3c-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"ok":true}"#));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_stage_r3d_routes_methods_csrf_limits_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3d-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/v1/app-catalog?category=all HTTP/1.1", r#"{"catalog":[]}"#),
                ("GET /api/v1/features?installed=1 HTTP/1.1", r#"{"features":[]}"#),
                ("GET /api/v1/sys/audit?limit=50 HTTP/1.1", r#"{"events":[]}"#),
                ("GET /api/v1/infra/providers?action=list HTTP/1.1", r#"{"providers":[]}"#),
                ("POST /api/v1/infra/providers?action=upsert HTTP/1.1", r#"{"saved":true}"#),
                ("DELETE /api/v1/infra/providers?providerId=cloudflare HTTP/1.1", r#"{"deleted":true}"#),
                ("GET /api/v1/agent-vault?scope=project HTTP/1.1", r#"{"notes":[]}"#),
                ("POST /api/v1/agent-vault?action=sync HTTP/1.1", r#"{"synced":true}"#),
                ("GET /api/v1/agent-groups HTTP/1.1", r#"{"groups":[]}"#),
                ("POST /api/v1/agent-groups HTTP/1.1", r#"{"groupId":"g-1"}"#),
                ("GET /api/v1/agent-profiles HTTP/1.1", r#"{"profiles":[]}"#),
                ("POST /api/v1/agent-profiles HTTP/1.1", r#"{"profileId":"p-1"}"#),
                ("GET /api/v1/agent-sessions?limit=20 HTTP/1.1", r#"{"sessions":[]}"#),
                ("POST /api/v1/agent-sessions?action=open HTTP/1.1", r#"{"sessionId":"s-1"}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r3d-tok\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unlisted routes and subpaths MUST return 404 without contacting upstream
        for unlisted in [
            "/api/v1/exec/run",
            "/api/v1/editor/exec",
            "/api/v1/app-catalog/extra",
            "/api/v1/infra/providers/extra",
            "/api/v1/agent-sessions/extra",
        ] {
            let r_get = send(&format!("GET {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 404 Not Found") && r_get.contains("not_found"), "GET {unlisted}: {r_get}");
            let r_post = send(&format!("POST {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 404 Not Found") && r_post.contains("not_found"), "POST {unlisted}: {r_post}");
        }

        // /api/v1/app-catalog: GET only
        let r = send("GET /api/v1/app-catalog?category=all HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"catalog":[]}"#));
        assert!(send("POST /api/v1/app-catalog HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let cat_post = send("POST /api/v1/app-catalog HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(cat_post.starts_with("HTTP/1.1 405 Method Not Allowed") && cat_post.contains("Allow: GET\r\n"));

        // /api/v1/features: GET only
        let r = send("GET /api/v1/features?installed=1 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"features":[]}"#));
        assert!(send("POST /api/v1/features HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let feat_post = send("POST /api/v1/features HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(feat_post.starts_with("HTTP/1.1 405 Method Not Allowed") && feat_post.contains("Allow: GET\r\n"));

        // /api/v1/sys/audit: GET only
        let r = send("GET /api/v1/sys/audit?limit=50 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"events":[]}"#));
        assert!(send("POST /api/v1/sys/audit HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let aud_post = send("POST /api/v1/sys/audit HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(aud_post.starts_with("HTTP/1.1 405 Method Not Allowed") && aud_post.contains("Allow: GET\r\n"));

        // /api/v1/infra/providers: GET, POST, DELETE (<=65,536 bytes, CSRF depth-2 on POST & DELETE)
        let r = send("GET /api/v1/infra/providers?action=list HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"providers":[]}"#));
        assert!(send("POST /api/v1/infra/providers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("DELETE /api/v1/infra/providers?providerId=cloudflare HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\n\r\n").starts_with("HTTP/1.1 403 Forbidden"));
        let prov_patch = send("PATCH /api/v1/infra/providers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(prov_patch.starts_with("HTTP/1.1 405 Method Not Allowed") && prov_patch.contains("Allow: GET, POST, DELETE\r\n"));
        assert!(send("POST /api/v1/infra/providers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(send("DELETE /api/v1/infra/providers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r_post = send("POST /api/v1/infra/providers?action=upsert HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_post.starts_with("HTTP/1.1 200 OK") && r_post.contains(r#"{"saved":true}"#));
        let r_del = send("DELETE /api/v1/infra/providers?providerId=cloudflare HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(r_del.starts_with("HTTP/1.1 200 OK") && r_del.contains(r#"{"deleted":true}"#));

        // /api/v1/agent-vault: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/agent-vault?scope=project HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"notes":[]}"#));
        assert!(send("POST /api/v1/agent-vault HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let av_del = send("DELETE /api/v1/agent-vault HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(av_del.starts_with("HTTP/1.1 405 Method Not Allowed") && av_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/agent-vault HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/agent-vault?action=sync HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"synced":true}"#));

        // /api/v1/agent-groups: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/agent-groups HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"groups":[]}"#));
        assert!(send("POST /api/v1/agent-groups HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let ag_del = send("DELETE /api/v1/agent-groups HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(ag_del.starts_with("HTTP/1.1 405 Method Not Allowed") && ag_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/agent-groups HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/agent-groups HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"groupId":"g-1"}"#));

        // /api/v1/agent-profiles: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/agent-profiles HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"profiles":[]}"#));
        assert!(send("POST /api/v1/agent-profiles HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let ap_del = send("DELETE /api/v1/agent-profiles HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(ap_del.starts_with("HTTP/1.1 405 Method Not Allowed") && ap_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/agent-profiles HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/agent-profiles HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"profileId":"p-1"}"#));

        // /api/v1/agent-sessions: GET + POST (<=65,536 bytes, CSRF-protected)
        let r = send("GET /api/v1/agent-sessions?limit=20 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"sessions":[]}"#));
        assert!(send("POST /api/v1/agent-sessions HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let as_del = send("DELETE /api/v1/agent-sessions HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(as_del.starts_with("HTTP/1.1 405 Method Not Allowed") && as_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/agent-sessions HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/agent-sessions?action=open HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3d-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"sessionId":"s-1"}"#));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_stage_r3e_routes_methods_csrf_limits_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3e-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/v1/shell-apps HTTP/1.1", r#"{"apps":[]}"#),
                ("POST /api/v1/shell-apps HTTP/1.1", r#"{"installed":true}"#),
                ("GET /api/v1/camoufox/service HTTP/1.1", r#"{"running":false}"#),
                ("POST /api/v1/camoufox/service HTTP/1.1", r#"{"started":true}"#),
                ("GET /api/v1/camoufox/session HTTP/1.1", r#"{"sessions":[]}"#),
                ("POST /api/v1/camoufox/session HTTP/1.1", r#"{"sessionId":"cf-1"}"#),
                ("DELETE /api/v1/camoufox/session?id=cf-1 HTTP/1.1", r#"{"closed":true}"#),
                ("GET /api/v1/desktop/containers HTTP/1.1", r#"{"containers":[]}"#),
                ("POST /api/v1/desktop/containers HTTP/1.1", r#"{"containerId":"dc-1"}"#),
                ("POST /api/v1/desktop/lifecycle HTTP/1.1", r#"{"state":"started"}"#),
                ("GET /api/v1/fs/raw?path=notes.txt HTTP/1.1", r#"{"content":"hi"}"#),
                ("GET /api/v1/fs/search?q=readme HTTP/1.1", r#"{"hits":[]}"#),
                ("GET /api/v1/fs/usage?path=/ HTTP/1.1", r#"{"used":1,"total":2}"#),
                ("GET /api/v1/stock/search?q=desk HTTP/1.1", r#"{"results":[]}"#),
                ("GET /api/v1/sys/update HTTP/1.1", r#"{"available":false}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r3e-tok\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unlisted routes and subpaths MUST return 404 without contacting upstream
        for unlisted in [
            "/api/v1/exec/run",
            "/api/v1/editor/exec",
            "/api/v1/camoufox/session/extra",
            "/api/v1/desktop/lifecycle/extra",
            "/api/v1/fs/raw/extra",
            "/api/v1/sys/update/extra",
        ] {
            let r_get = send(&format!("GET {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 404 Not Found") && r_get.contains("not_found"), "GET {unlisted}: {r_get}");
            let r_post = send(&format!("POST {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 404 Not Found") && r_post.contains("not_found"), "POST {unlisted}: {r_post}");
        }

        // /api/v1/shell-apps: GET + POST (<=65,536 bytes, CSRF depth-2)
        let r = send("GET /api/v1/shell-apps HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"apps":[]}"#));
        assert!(send("POST /api/v1/shell-apps HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let sa_del = send("DELETE /api/v1/shell-apps HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(sa_del.starts_with("HTTP/1.1 405 Method Not Allowed") && sa_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/shell-apps HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/shell-apps HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"installed":true}"#));

        // /api/v1/camoufox/service: GET + POST (<=65,536 bytes, CSRF depth-2)
        let r = send("GET /api/v1/camoufox/service HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"running":false}"#));
        assert!(send("POST /api/v1/camoufox/service HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let cs_del = send("DELETE /api/v1/camoufox/service HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(cs_del.starts_with("HTTP/1.1 405 Method Not Allowed") && cs_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/camoufox/service HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/camoufox/service HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"started":true}"#));

        // /api/v1/camoufox/session: GET + POST + DELETE (<=65,536 bytes, CSRF depth-2 on POST & DELETE)
        let r = send("GET /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"sessions":[]}"#));
        assert!(send("POST /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("DELETE /api/v1/camoufox/session?id=cf-1 HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\n\r\n").starts_with("HTTP/1.1 403 Forbidden"));
        let cf_patch = send("PATCH /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(cf_patch.starts_with("HTTP/1.1 405 Method Not Allowed") && cf_patch.contains("Allow: GET, POST, DELETE\r\n"));
        assert!(send("POST /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        assert!(send("DELETE /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r_post = send("POST /api/v1/camoufox/session HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_post.starts_with("HTTP/1.1 200 OK") && r_post.contains(r#"{"sessionId":"cf-1"}"#));
        let r_del = send("DELETE /api/v1/camoufox/session?id=cf-1 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(r_del.starts_with("HTTP/1.1 200 OK") && r_del.contains(r#"{"closed":true}"#));

        // /api/v1/desktop/containers: GET + POST (<=65,536 bytes, CSRF depth-2)
        let r = send("GET /api/v1/desktop/containers HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\n\r\n");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"containers":[]}"#));
        assert!(send("POST /api/v1/desktop/containers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let dc_del = send("DELETE /api/v1/desktop/containers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
        assert!(dc_del.starts_with("HTTP/1.1 405 Method Not Allowed") && dc_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/v1/desktop/containers HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/desktop/containers HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"containerId":"dc-1"}"#));

        // /api/v1/desktop/lifecycle: POST only (<=65,536 bytes, 405 on GET, CSRF depth-2)
        let lc_get = send("GET /api/v1/desktop/lifecycle HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\n\r\n");
        assert!(lc_get.starts_with("HTTP/1.1 405 Method Not Allowed") && lc_get.contains("Allow: POST\r\n"));
        assert!(send("POST /api/v1/desktop/lifecycle HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/v1/desktop/lifecycle HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r = send("POST /api/v1/desktop/lifecycle HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(r#"{"state":"started"}"#));

        // Read routes; software update also allows an explicitly authorized POST.
        for (target, body_fragment) in [
            ("/api/v1/fs/raw?path=notes.txt", r#"{"content":"hi"}"#),
            ("/api/v1/fs/search?q=readme", r#"{"hits":[]}"#),
            ("/api/v1/fs/usage?path=/", r#"{"used":1,"total":2}"#),
            ("/api/v1/stock/search?q=desk", r#"{"results":[]}"#),
            ("/api/v1/sys/update", r#"{"available":false}"#),
        ] {
            let r = send(&format!(
                "GET {target} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3e-tok\r\nAuthorization: Bearer strip\r\n\r\n"
            ));
            assert!(r.starts_with("HTTP/1.1 200 OK") && r.contains(body_fragment), "GET {target}: {r}");
            let path_only = target.split_once('?').map_or(target, |(p, _)| p);
            assert!(send(&format!(
                "POST {path_only} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{{}}"
            )).starts_with("HTTP/1.1 403 Forbidden"));
            if path_only == "/api/v1/sys/update" {
                let refused = send("DELETE /api/v1/sys/update HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\n\r\n");
                assert!(refused.starts_with("HTTP/1.1 405 Method Not Allowed") && refused.contains("Allow: GET, POST\r\n"));
                assert!(send("POST /api/v1/sys/update HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 4097\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
                continue;
            }
            let r_post = send(&format!(
                "POST {path_only} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"
            ));
            assert!(r_post.starts_with("HTTP/1.1 405 Method Not Allowed") && r_post.contains("Allow: GET\r\n"), "POST {path_only}: {r_post}");
        }

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn enforces_stage_r3f_routes_methods_csrf_limits_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3f-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/v1/desktop/screenshot?id=dc-1 HTTP/1.1", r#"{"image":"base64"}"#),
                ("POST /api/v1/fs/copy HTTP/1.1", r#"{"copied":true}"#),
                ("POST /api/v1/fs/move HTTP/1.1", r#"{"moved":true}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r3f-tok\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unlisted routes and subpaths MUST return 404 without contacting upstream
        for unlisted in [
            "/api/v1/exec/run",
            "/api/v1/editor/exec",
            "/api/v1/desktop/screenshot/extra",
            "/api/v1/fs/copy/extra",
            "/api/v1/fs/move/extra",
        ] {
            let r_get = send(&format!("GET {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3f-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 404 Not Found") && r_get.contains("not_found"), "GET {unlisted}: {r_get}");
            let r_post = send(&format!("POST {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3f-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 404 Not Found") && r_post.contains("not_found"), "POST {unlisted}: {r_post}");
        }

        // /api/v1/desktop/screenshot: GET only (0 bytes, 405 on POST, CSRF depth-2 on cross-site POST)
        let r_ss = send("GET /api/v1/desktop/screenshot?id=dc-1 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3f-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r_ss.starts_with("HTTP/1.1 200 OK") && r_ss.contains(r#"{"image":"base64"}"#));
        assert!(send("POST /api/v1/desktop/screenshot HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let ss_post = send("POST /api/v1/desktop/screenshot HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(ss_post.starts_with("HTTP/1.1 405 Method Not Allowed") && ss_post.contains("Allow: GET\r\n"));

        // /api/v1/fs/copy & /api/v1/fs/move: POST only (<=65,536 bytes, 405 on GET, CSRF depth-2)
        for (target, body_fragment) in [
            ("/api/v1/fs/copy", r#"{"copied":true}"#),
            ("/api/v1/fs/move", r#"{"moved":true}"#),
        ] {
            let r_get = send(&format!("GET {target} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3f-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 405 Method Not Allowed") && r_get.contains("Allow: POST\r\n"), "GET {target}: {r_get}");
            assert!(send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{{}}")).starts_with("HTTP/1.1 403 Forbidden"));
            assert!(send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nOrigin: https://evil.example\r\nCookie: session=r3f-tok\r\nContent-Length: 2\r\n\r\n{{}}")).starts_with("HTTP/1.1 403 Forbidden"));
            assert!(send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 65537\r\n\r\n")).starts_with("HTTP/1.1 413 Payload Too Large"));
            let r_ok = send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3f-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_ok.starts_with("HTTP/1.1 200 OK") && r_ok.contains(body_fragment), "POST {target}: {r_ok}");
        }

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    fn native_fixture(routes: &'static [&'static str], cookie: &'static str) -> (Option<HostOrigin>, thread::JoinHandle<()>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let origin = parse_loopback_origin(&format!("http://{}", listener.local_addr().unwrap())).unwrap();
        let join = thread::spawn(move || {
            for route in routes {
                let (mut conn, _) = listener.accept().unwrap();
                conn.set_read_timeout(Some(Duration::from_secs(2))).unwrap();
                let mut raw = Vec::new();
                let mut buf = [0u8; 512];
                while !raw.ends_with(b"\r\n\r\n") {
                    let n = conn.read(&mut buf).unwrap();
                    assert!(n > 0 && raw.len() < 8192);
                    raw.extend_from_slice(&buf[..n]);
                }
                let request = String::from_utf8(raw).unwrap();
                assert!(request.starts_with("GET /api/auth/me HTTP/1.1\r\n"));
                assert!(request.contains(&format!("X-MSO-Native-Route: /api/v1/{route}\r\n")));
                assert!(request.contains(&format!("Cookie: {cookie}\r\n")));
                write!(conn, "HTTP/1.1 204 No Content\r\nX-MSO-Native-Authorized: /api/v1/{route}\r\n\r\n").unwrap();
            }
        });
        (Some(origin), join)
    }

    #[test]
    fn serves_native_sys_metrics_with_live_authorization() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r4-metrics-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let assets = AssetRoot::open(&dir).unwrap();
        let (api_origin, auth) = native_fixture(&["sys/stats"], "theme=dark; __Host-session=r4-tok");
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: true,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Missing or empty session= cookie fails closed with 401.
        let r_no_cookie = send("GET /api/v1/sys/stats HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_no_cookie.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_no_cookie}");
        assert!(r_no_cookie.contains("Cache-Control: no-store\r\n"));
        assert!(r_no_cookie.contains(r#"{"error":"unauthorized"}"#));

        let r_empty_session = send("GET /api/v1/sys/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=\r\n\r\n");
        assert!(r_empty_session.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_empty_session}");

        // Method and CSRF guards still apply without contacting upstream.
        let r_cross = send("POST /api/v1/sys/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_cross.starts_with("HTTP/1.1 403 Forbidden"));
        let r_405 = send("POST /api/v1/sys/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nCookie: session=ok\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_405.starts_with("HTTP/1.1 405 Method Not Allowed") && r_405.contains("Allow: GET\r\n"));

        // Valid session= cookie serves native Linux metrics directly.
        let r_ok = send("GET /api/v1/sys/stats HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: theme=dark; __Host-session=r4-tok\r\n\r\n");
        if cfg!(target_os = "linux") {
            assert!(r_ok.starts_with("HTTP/1.1 200 OK"), "got: {r_ok}");
            assert!(r_ok.contains("X-MSO-Native-Handler: sys_metrics\r\n"));
            assert!(r_ok.contains("Cache-Control: no-store\r\n"));
            let body = r_ok.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
            assert!(body.starts_with('{') && body.ends_with('}'), "invalid JSON body: {body}");
            assert!(body.contains(r#""cpu":{"pct":"#), "missing cpu block: {body}");
            assert!(body.contains(r#""mem":{"used":"#), "missing mem block: {body}");
        } else {
            assert!(r_ok.starts_with("HTTP/1.1 500 Internal Server Error"), "got: {r_ok}");
        }

        auth.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn serves_native_fs_search_with_live_authorization_and_jail_exclusions() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r4-fs-assets-{nanos}"));
        let jail = std::env::temp_dir().join(format!("mso-rust-srv-r4-fs-jail-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        fs::create_dir_all(jail.join("notes")).unwrap();
        fs::create_dir_all(jail.join("src")).unwrap();
        fs::create_dir_all(jail.join(".ssh")).unwrap();
        fs::create_dir_all(jail.join(".mso")).unwrap();
        fs::create_dir_all(jail.join(".git")).unwrap();
        fs::create_dir_all(jail.join("node_modules/pkg")).unwrap();

        fs::write(jail.join("notes/hello.txt"), "safe").unwrap();
        fs::write(jail.join("src/hello-world.rs"), "fn main() {}").unwrap();
        fs::write(jail.join("other.txt"), "no match").unwrap();
        fs::write(jail.join(".env"), "SECRET=hello").unwrap();
        fs::write(jail.join(".env.hello"), "SECRET=2").unwrap();
        fs::write(jail.join(".ssh/hello_key"), "private").unwrap();
        fs::write(jail.join(".mso/hello.json"), "{}").unwrap();
        fs::write(jail.join(".git/hello.txt"), "git").unwrap();
        fs::write(jail.join("node_modules/pkg/hello.js"), "nm").unwrap();

        let assets = AssetRoot::open(&dir).unwrap();
        let (api_origin, auth) = native_fixture(&["fs/search", "fs/search"], "session=r4-fs");
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: Some(jail.clone()),
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Missing or empty session= cookie fails closed with 401.
        let r_no_cookie = send("GET /api/v1/fs/search?q=hello HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_no_cookie.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_no_cookie}");
        assert!(r_no_cookie.contains("Cache-Control: no-store\r\n"));

        let r_bad_cookie = send("GET /api/v1/fs/search?q=hello HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: other=1\r\n\r\n");
        assert!(r_bad_cookie.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_bad_cookie}");

        // Method and CSRF guards still apply without contacting upstream.
        assert!(send("POST /api/v1/fs/search?q=hello HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        let r_405 = send("POST /api/v1/fs/search?q=hello HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: same-origin\r\nCookie: session=ok\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_405.starts_with("HTTP/1.1 405 Method Not Allowed") && r_405.contains("Allow: GET\r\n"));

        // Valid session= cookie returns jailed matches only, excluding .env, .ssh, .mso, .git, node_modules.
        let r_ok = send("GET /api/v1/fs/search?q=hello HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_ok.starts_with("HTTP/1.1 200 OK"), "got: {r_ok}");
        assert!(r_ok.contains("X-MSO-Native-Handler: fs_jail\r\n"));
        assert!(r_ok.contains("Cache-Control: no-store\r\n"));
        let body = r_ok.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert_eq!(body, r#"{"matches":["notes/hello.txt","src/hello-world.rs"]}"#);
        assert!(!body.contains(".env") && !body.contains(".ssh") && !body.contains(".mso"));

        // Percent-encoded query decodes cleanly.
        let r_enc = send("GET /api/v1/fs/search?foo=1&q=hello%2Dworld HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_enc.starts_with("HTTP/1.1 200 OK"), "got: {r_enc}");
        let body_enc = r_enc.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert_eq!(body_enc, r#"{"matches":["src/hello-world.rs"]}"#);

        auth.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&jail);
    }

    #[test]
    fn enforces_auth_password_and_account_routes_methods_csrf_and_limits() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r4-auth-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("POST /api/auth/password HTTP/1.1", r#"{"ok":true}"#),
                ("GET /api/auth/account HTTP/1.1", r#"{"username":"owner"}"#),
                ("POST /api/auth/account HTTP/1.1", r#"{"saved":true}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r4-auth\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // /api/auth/password: POST only (<=16 KiB, CSRF depth-2)
        let pw_get = send("GET /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r4-auth\r\n\r\n");
        assert!(pw_get.starts_with("HTTP/1.1 405 Method Not Allowed") && pw_get.contains("Allow: POST\r\n"));
        let pw_del = send("DELETE /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nCookie: session=r4-auth\r\n\r\n");
        assert!(pw_del.starts_with("HTTP/1.1 405 Method Not Allowed") && pw_del.contains("Allow: POST\r\n"));
        assert!(send("POST /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nOrigin: https://evil.example\r\nCookie: session=r4-auth\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 16385\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let pw_ok = send("POST /api/auth/password HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r4-auth\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(pw_ok.starts_with("HTTP/1.1 200 OK") && pw_ok.contains(r#"{"ok":true}"#));

        // /api/auth/account: GET + POST (<=16 KiB, CSRF depth-2)
        let acct_del = send("DELETE /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nCookie: session=r4-auth\r\n\r\n");
        assert!(acct_del.starts_with("HTTP/1.1 405 Method Not Allowed") && acct_del.contains("Allow: GET, POST\r\n"));
        assert!(send("POST /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nOrigin: https://evil.example\r\nCookie: session=r4-auth\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 16385\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let acct_get = send("GET /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r4-auth\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(acct_get.starts_with("HTTP/1.1 200 OK") && acct_get.contains(r#"{"username":"owner"}"#));
        let acct_post = send("POST /api/auth/account HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r4-auth\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: application/json\r\nContent-Length: 2\r\n\r\n{}");
        assert!(acct_post.starts_with("HTTP/1.1 200 OK") && acct_post.contains(r#"{"saved":true}"#));

        // Subpaths remain unlisted (404)
        assert!(send("POST /api/auth/password/extra HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 404 Not Found"));
        assert!(send("GET /api/auth/account/extra HTTP/1.1\r\nHost: mso.example.com\r\n\r\n").starts_with("HTTP/1.1 404 Not Found"));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn serves_loopback_healthz_without_contacting_upstream() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-healthz-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        up_listener.set_nonblocking(true).unwrap();
        let up_port = up_listener.local_addr().unwrap().port();

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        let r_get = send("GET /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_get.starts_with("HTTP/1.1 200 OK"), "got: {r_get}");
        assert!(r_get.contains("Content-Type: application/json; charset=utf-8\r\n"));
        assert!(r_get.contains("Cache-Control: no-store\r\n"));
        let body = r_get.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        let sha = env!("MSO_RUST_BUILD_SHA_JSON");
        assert!(sha == "null" || (sha.len() == 42 && sha[1..41].bytes().all(|b| b.is_ascii_hexdigit())));
        assert_eq!(body, format!(r#"{{"ok":true,"runtime":"mso-shell-host","buildSha":{sha}}}"#));

        let r_head = send("HEAD /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_head.starts_with("HTTP/1.1 200 OK"), "got: {r_head}");
        assert!(r_head.contains("Cache-Control: no-store\r\n"));
        assert!(r_head.contains(&format!("Content-Length: {}\r\n", body.len())));
        assert_eq!(r_head.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("x"), "");

        let r_post = send("POST /healthz HTTP/1.1\r\nHost: 127.0.0.1\r\nContent-Length: 2\r\n\r\n{}");
        assert!(r_post.starts_with("HTTP/1.1 405 Method Not Allowed") && r_post.contains("Allow: GET, HEAD\r\n"));

        assert!(
            matches!(up_listener.accept(), Err(ref e) if e.kind() == io::ErrorKind::WouldBlock),
            "/healthz must never contact upstream"
        );

        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn forwards_oauth_consent_page_instead_of_reserving_it() {
        // The asset root reserves /oauth for the machine endpoints, so the consent page
        // 404'd under mso-shell-host: the browser could never approve an MCP client.
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-consent-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            for expected in [
                "GET /oauth/authorize?client_id=cli&state=s1 HTTP/1.1",
                "POST /oauth/authorize HTTP/1.1",
            ] {
                let (mut conn, _) = up_listener.accept().unwrap();
                let n = conn.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected), "expected {expected}, got: {req}");
                assert!(req.contains("Cookie: session=consent\r\n"), "cookie not forwarded: {req}");
                assert!(!req.contains("Authorization: Bearer"), "Authorization must not be forwarded: {req}");
                let body = if expected.starts_with("GET") { "consent-html" } else { "approved" };
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n{body}");
                conn.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        let get = send("GET /oauth/authorize?client_id=cli&state=s1 HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=consent\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(get.starts_with("HTTP/1.1 200 OK"), "got: {get}");
        assert!(get.ends_with("consent-html"), "got: {get}");

        // The consent form is a browser mutation, so CSRF depth-2 applies.
        let cross_site = send("POST /oauth/authorize HTTP/1.1\r\nHost: 127.0.0.1\r\nSec-Fetch-Site: cross-site\r\nCookie: session=consent\r\nContent-Length: 2\r\n\r\n{}");
        assert!(cross_site.starts_with("HTTP/1.1 403 Forbidden"), "got: {cross_site}");

        let post = send("POST /oauth/authorize HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=consent\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(post.starts_with("HTTP/1.1 200 OK"), "got: {post}");
        assert!(post.ends_with("approved"), "got: {post}");

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn serves_native_fs_list_and_read_with_live_authorization_and_jail_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r4-listread-assets-{nanos}"));
        let jail = std::env::temp_dir().join(format!("mso-rust-srv-r4-listread-jail-{nanos}"));
        let outside = std::env::temp_dir().join(format!("mso-rust-srv-r4-listread-outside-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "outside-secret").unwrap();

        fs::create_dir_all(jail.join("notes")).unwrap();
        fs::create_dir_all(jail.join(".ssh")).unwrap();
        fs::create_dir_all(jail.join(".mso")).unwrap();
        fs::write(jail.join("readme.txt"), "top").unwrap();
        fs::write(jail.join("notes/hello.txt"), "hello \"mso\"\nline2").unwrap();
        fs::write(jail.join("huge.txt"), vec![b'a'; fs_jail::DEFAULT_MAX_READ_BYTES + 1]).unwrap();
        fs::write(jail.join(".env"), "SECRET=1").unwrap();
        fs::write(jail.join(".ssh/id_rsa"), "priv").unwrap();
        fs::write(jail.join(".mso/vault.json"), "{}").unwrap();

        #[cfg(unix)]
        {
            use std::os::unix::fs::symlink;
            symlink(outside.join("secret.txt"), jail.join("escape.txt")).unwrap();
        }

        let assets = AssetRoot::open(&dir).unwrap();
        let (api_origin, auth) = native_fixture(&["fs/list", "fs/list", "fs/list", "fs/list", "fs/read", "fs/read", "fs/read", "fs/read", "fs/read", "fs/read"], "session=r4-fs");
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: Some(jail.clone()),
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Native fs/list requires session= cookie (401 without)
        let r_list_no_cookie = send("GET /api/v1/fs/list?path=~ HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_list_no_cookie.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_list_no_cookie}");
        assert!(r_list_no_cookie.contains("Cache-Control: no-store\r\n"));

        // Native fs/list root returns MSO shape and excludes .env, .ssh, .mso, and escaping symlinks
        let r_list_root = send("GET /api/v1/fs/list?path=~ HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_list_root.starts_with("HTTP/1.1 200 OK"), "got: {r_list_root}");
        assert!(r_list_root.contains("X-MSO-Native-Handler: fs_jail\r\n"));
        assert!(r_list_root.contains("Cache-Control: no-store\r\n"));
        let root_body = r_list_root.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert!(root_body.starts_with(r#"{"path":".","parent":null,"entries":["#), "body: {root_body}");
        assert!(root_body.contains(r#""name":"notes","kind":"dir","size":0,"mtime_ms":"#));
        assert!(root_body.contains(r#""name":"readme.txt","kind":"file","size":3,"mtime_ms":"#));
        assert!(!root_body.contains(".env") && !root_body.contains(".ssh") && !root_body.contains(".mso"));
        assert!(!root_body.contains("escape.txt"));

        // Native fs/list subdir sets path and parent
        let r_list_sub = send("GET /api/v1/fs/list?path=notes HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_list_sub.starts_with("HTTP/1.1 200 OK"), "got: {r_list_sub}");
        let sub_body = r_list_sub.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert!(sub_body.starts_with(r#"{"path":"notes","parent":".","entries":[{"name":"hello.txt","kind":"file","size":17,"mtime_ms":"#), "body: {sub_body}");

        // Native fs/list traversal -> 400, sensitive -> 403
        assert!(send("GET /api/v1/fs/list?path=../etc HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n").starts_with("HTTP/1.1 400 Bad Request"));
        assert!(send("GET /api/v1/fs/list?path=.ssh HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n").starts_with("HTTP/1.1 403 Forbidden"));

        // Native fs/read requires session= cookie (401 without)
        let r_read_no_cookie = send("GET /api/v1/fs/read?path=notes/hello.txt HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n");
        assert!(r_read_no_cookie.starts_with("HTTP/1.1 401 Unauthorized"), "got: {r_read_no_cookie}");

        // Native fs/read returns 200 + JSON-encoded string content for safe file
        let r_read_ok = send("GET /api/v1/fs/read?path=notes%2Fhello.txt HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_read_ok.starts_with("HTTP/1.1 200 OK"), "got: {r_read_ok}");
        assert!(r_read_ok.contains("X-MSO-Native-Handler: fs_jail\r\n"));
        assert!(r_read_ok.contains("Cache-Control: no-store\r\n"));
        let read_body = r_read_ok.split_once("\r\n\r\n").map(|(_, b)| b).unwrap_or("");
        assert_eq!(read_body, r#""hello \"mso\"\nline2""#);

        // Native fs/read denies sensitive paths with 403
        let r_read_env = send("GET /api/v1/fs/read?path=.env HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_read_env.starts_with("HTTP/1.1 403 Forbidden"), "got: {r_read_env}");
        assert!(r_read_env.contains("X-MSO-Native-Handler: fs_jail\r\n"));

        // Native fs/read blocks traversal (raw and percent-encoded) with 400
        let r_read_trav = send("GET /api/v1/fs/read?path=../etc/passwd HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_read_trav.starts_with("HTTP/1.1 400 Bad Request"), "got: {r_read_trav}");
        let r_read_trav_enc = send("GET /api/v1/fs/read?path=%2e%2e%2fetc%2fpasswd HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n");
        assert!(r_read_trav_enc.starts_with("HTTP/1.1 400 Bad Request"), "got: {r_read_trav_enc}");

        // Native fs/read rejects directories (400) and files > 512 KiB (413)
        assert!(send("GET /api/v1/fs/read?path=notes HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n").starts_with("HTTP/1.1 400 Bad Request"));
        assert!(send("GET /api/v1/fs/read?path=huge.txt HTTP/1.1\r\nHost: 127.0.0.1\r\nCookie: session=r4-fs\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));

        auth.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&jail);
        let _ = fs::remove_dir_all(&outside);
    }

    #[test]
    fn enforces_stage_r3g_routes_methods_csrf_limits_and_unlisted_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r3g-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();

        let up_listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_thread = thread::spawn(move || {
            let mut buf = [0u8; 4096];
            let cases: &[(&str, &str)] = &[
                ("GET /api/health HTTP/1.1", r#"{"ok":true}"#),
                ("GET /api/status HTTP/1.1", r#"{"status":"ok"}"#),
                ("POST /api/v1/fs/upload?dest=notes HTTP/1.1", r#"{"written":1}"#),
                ("GET /api/v1/fs/zip?paths=notes HTTP/1.1", r#"{"zipped":true}"#),
            ];
            for (expected_line, resp_body) in cases {
                let (mut s, _) = up_listener.accept().unwrap();
                let n = s.read(&mut buf).unwrap();
                let req = String::from_utf8_lossy(&buf[..n]);
                assert!(req.starts_with(expected_line), "expected {expected_line}, got: {req}");
                assert!(req.contains("Host: mso.example.com\r\n"), "Host not preserved: {req}");
                assert!(req.contains("Cookie: session=r3g-tok\r\n"), "Cookie not preserved: {req}");
                assert!(!req.contains("Authorization:"), "Authorization must not be forwarded: {req}");
                let resp = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{resp_body}");
                s.write_all(resp.as_bytes()).unwrap();
            }
        });

        let assets = AssetRoot::open(&dir).unwrap();
        let api_origin = Some(parse_loopback_origin(&format!("http://127.0.0.1:{up_port}")).unwrap());
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: false,
            native_fs_root: None,
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // Unlisted routes and subpaths MUST return 404 without contacting upstream
        for unlisted in [
            "/api/v1/exec/run",
            "/api/v1/editor/exec",
            "/api/health/extra",
            "/api/status/extra",
            "/api/v1/fs/upload/extra",
            "/api/v1/fs/zip/extra",
        ] {
            let r_get = send(&format!("GET {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\n\r\n"));
            assert!(r_get.starts_with("HTTP/1.1 404 Not Found") && r_get.contains("not_found"), "GET {unlisted}: {r_get}");
            let r_post = send(&format!("POST {unlisted} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 404 Not Found") && r_post.contains("not_found"), "POST {unlisted}: {r_post}");
        }

        // /api/health & /api/status: GET only (0 bytes, 405 on POST, CSRF depth-2 on cross-site POST)
        for (target, body_fragment) in [
            ("/api/health", r#"{"ok":true}"#),
            ("/api/status", r#"{"status":"ok"}"#),
        ] {
            let r_ok = send(&format!("GET {target} HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\nAuthorization: Bearer strip\r\n\r\n"));
            assert!(r_ok.starts_with("HTTP/1.1 200 OK") && r_ok.contains(body_fragment), "GET {target}: {r_ok}");
            assert!(send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{{}}")).starts_with("HTTP/1.1 403 Forbidden"));
            let r_post = send(&format!("POST {target} HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{{}}"));
            assert!(r_post.starts_with("HTTP/1.1 405 Method Not Allowed") && r_post.contains("Allow: GET\r\n"), "POST {target}: {r_post}");
        }

        // /api/v1/fs/upload: POST only (<= 4 MiB, CSRF depth-2)
        let up_get = send("GET /api/v1/fs/upload HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\n\r\n");
        assert!(up_get.starts_with("HTTP/1.1 405 Method Not Allowed") && up_get.contains("Allow: POST\r\n"));
        assert!(send("POST /api/v1/fs/upload HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: cross-site\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/v1/fs/upload HTTP/1.1\r\nHost: mso.example.com\r\nOrigin: https://evil.example\r\nCookie: session=r3g-tok\r\nContent-Length: 2\r\n\r\n{}").starts_with("HTTP/1.1 403 Forbidden"));
        assert!(send("POST /api/v1/fs/upload HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 4194305\r\n\r\n").starts_with("HTTP/1.1 413 Payload Too Large"));
        let r_up = send("POST /api/v1/fs/upload?dest=notes HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\nAuthorization: Bearer strip\r\nSec-Fetch-Site: same-origin\r\nContent-Type: multipart/form-data; boundary=x\r\nContent-Length: 6\r\n\r\n--x--\n");
        assert!(r_up.starts_with("HTTP/1.1 200 OK") && r_up.contains(r#"{"written":1}"#));

        // /api/v1/fs/zip: GET only (<= 64 KiB). The route exports GET because the
        // archive is streamed back, so a POST there was a 405 through the proxy.
        let zip_post = send("POST /api/v1/fs/zip HTTP/1.1\r\nHost: mso.example.com\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(zip_post.starts_with("HTTP/1.1 405 Method Not Allowed") && zip_post.contains("Allow: GET\r\n"));
        let r_zip = send("GET /api/v1/fs/zip?paths=notes HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=r3g-tok\r\nAuthorization: Bearer strip\r\n\r\n");
        assert!(r_zip.starts_with("HTTP/1.1 200 OK") && r_zip.contains(r#"{"zipped":true}"#));

        up_thread.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn handles_native_sys_processes_and_fs_usage_with_auth_and_jail_guards() {
        let nanos = SystemTime::now().duration_since(UNIX_EPOCH).unwrap().as_nanos();
        let dir = std::env::temp_dir().join(format!("mso-rust-srv-r4-final-{nanos}"));
        let jail = std::env::temp_dir().join(format!("mso-rust-jail-r4-final-{nanos}"));
        let outside = std::env::temp_dir().join(format!("mso-rust-out-r4-final-{nanos}"));
        fs::create_dir_all(&dir).unwrap();
        fs::create_dir_all(jail.join("docs")).unwrap();
        fs::create_dir_all(jail.join(".ssh")).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(dir.join("index.html"), "<html>ok</html>").unwrap();
        fs::write(jail.join("hello.txt"), "hello").unwrap(); // 5 bytes
        fs::write(jail.join("docs/note.md"), "0123456789").unwrap(); // 10 bytes
        fs::write(jail.join(".env"), "SECRET=12345678901234567890").unwrap(); // excluded
        fs::write(jail.join(".ssh/id_rsa"), "PRIVATE").unwrap(); // excluded
        fs::write(outside.join("secret.txt"), "OUTSIDE").unwrap();

        let assets = AssetRoot::open(&dir).unwrap();
        let (api_origin, auth) = native_fixture(&["sys/processes", "fs/usage", "fs/usage", "fs/usage"], "session=ok");
        let mut srv = start_loopback_server(ServerConfig {
            port: 0,
            assets,
            api_origin,
            managed_hosts: ManagedHostConfig::default(),
            native_metrics: true,
            native_fs_root: Some(jail.clone()),
        })
        .unwrap();

        let send = |raw: &str| {
            let mut c = TcpStream::connect(srv.addr()).unwrap();
            c.write_all(raw.as_bytes()).unwrap();
            let mut out = String::new();
            c.read_to_string(&mut out).unwrap();
            out
        };

        // /api/v1/sys/processes: auth + method + live native response
        assert!(send("GET /api/v1/sys/processes HTTP/1.1\r\nHost: mso.example.com\r\n\r\n")
            .starts_with("HTTP/1.1 401 Unauthorized"));
        let proc_post = send("POST /api/v1/sys/processes HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(proc_post.starts_with("HTTP/1.1 405 Method Not Allowed") && proc_post.contains("Allow: GET\r\n"));
        let proc_ok = send("GET /api/v1/sys/processes?limit=5 HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\n\r\n");
        assert!(proc_ok.contains("X-MSO-Native-Handler: sys_procs\r\n"), "procs: {proc_ok}");
        if cfg!(target_os = "linux") {
            assert!(proc_ok.starts_with("HTTP/1.1 200 OK"), "procs: {proc_ok}");
            assert!(proc_ok.contains("\"pid\":") && proc_ok.contains("\"mem\":"));
        } else {
            assert!(
                proc_ok.starts_with("HTTP/1.1 500 Internal Server Error")
                    && proc_ok.contains("Operation failed"),
                "procs: {proc_ok}"
            );
        }

        // /api/v1/fs/usage: auth + method + jailed usage excluding sensitive files + traversal/denylist guards
        assert!(send("GET /api/v1/fs/usage?path=. HTTP/1.1\r\nHost: mso.example.com\r\n\r\n")
            .starts_with("HTTP/1.1 401 Unauthorized"));
        let usage_post = send("POST /api/v1/fs/usage HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\nSec-Fetch-Site: same-origin\r\nContent-Length: 2\r\n\r\n{}");
        assert!(usage_post.starts_with("HTTP/1.1 405 Method Not Allowed") && usage_post.contains("Allow: GET\r\n"));

        let usage_root = send("GET /api/v1/fs/usage?path=. HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\n\r\n");
        assert!(usage_root.starts_with("HTTP/1.1 200 OK"), "usage root: {usage_root}");
        assert!(usage_root.contains("X-MSO-Native-Handler: fs_jail\r\n"));
        assert!(
            usage_root.contains(r#"{"path":".","bytes":15,"files":2,"dirs":1,"truncated":false}"#),
            "expected sensitive files excluded (15 bytes, 2 files, 1 dir): {usage_root}"
        );

        let usage_trav = send("GET /api/v1/fs/usage?path=../outside HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\n\r\n");
        assert!(usage_trav.starts_with("HTTP/1.1 400 Bad Request") && usage_trav.contains("traversal_blocked"));

        let usage_ssh = send("GET /api/v1/fs/usage?path=.ssh HTTP/1.1\r\nHost: mso.example.com\r\nCookie: session=ok\r\n\r\n");
        assert!(usage_ssh.starts_with("HTTP/1.1 403 Forbidden") && usage_ssh.contains("sensitive_path_denied"));

        auth.join().unwrap();
        srv.stop();
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&jail);
        let _ = fs::remove_dir_all(&outside);
    }
}
