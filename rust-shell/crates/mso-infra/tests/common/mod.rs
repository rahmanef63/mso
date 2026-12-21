//! A fake Dokploy API on loopback. It keeps projects, environments, applications, domains
//! and deployments in memory, counts every request, and can be told to fail a given
//! endpoint in the ways a real Dokploy behind a proxy fails. No real Dokploy is contacted.

#![allow(dead_code)]

use std::collections::{HashMap, VecDeque};
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::{HeaderValue, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::Router;
use mso_infra::dokploy::{
    ApiRequest, ApiResponse, Dokploy, DokployConfig, HttpTransport, ReconcilePolicy, RetryPolicy,
    Transport, TransportError,
};
use serde_json::{json, Value};

pub const API_KEY: &str = "test-placeholder-not-a-key";

/// How one request to an endpoint should fail.
#[derive(Debug, Clone, Copy)]
pub enum Fault {
    /// Let the baseline read through before a failure on the next read.
    Pass,
    /// Apply the request, then answer with this status (a proxy 502 after Dokploy acted).
    ApplyThen(u16),
    /// Apply the request, then answer only after the client timeout.
    ApplyThenHang,
    /// Answer with this status without applying anything.
    Reject(u16),
    /// Answer 429 with `Retry-After` seconds, without applying anything.
    Throttle(u64),
}

#[derive(Debug, Default)]
pub struct FakeState {
    pub projects: Vec<Value>,
    pub environments: Vec<Value>,
    pub applications: Vec<Value>,
    pub domains: Vec<Value>,
    pub deployments: Vec<Value>,
    pub github_id: String,
    pub repositories: Vec<Value>,
    pub hits: Vec<String>,
    pub faults: HashMap<String, VecDeque<Fault>>,
    pub next_id: u32,
}

impl FakeState {
    fn id(&mut self, prefix: &str) -> String {
        self.next_id += 1;
        format!("{prefix}_{:08}", self.next_id)
    }

    pub fn count(&self, hit: &str) -> usize {
        self.hits.iter().filter(|seen| seen.as_str() == hit).count()
    }

    pub fn deployments_for(&self, application_id: &str) -> usize {
        self.deployments
            .iter()
            .filter(|row| row["applicationId"] == application_id)
            .count()
    }

    pub fn application(&self, application_id: &str) -> Value {
        self.applications
            .iter()
            .find(|row| row["applicationId"] == application_id)
            .cloned()
            .unwrap_or(Value::Null)
    }
}

pub type Shared = Arc<Mutex<FakeState>>;

pub struct Fake {
    pub state: Shared,
    pub addr: SocketAddr,
}

impl Fake {
    pub async fn start() -> Self {
        let state: Shared = Arc::new(Mutex::new(FakeState {
            github_id: "github_00000001".to_owned(),
            repositories: vec![
                json!({ "name": "example-app", "owner": { "login": "example-org" } }),
            ],
            ..FakeState::default()
        }));
        let app = Router::new().fallback(handle).with_state(state.clone());
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind");
        let addr = listener.local_addr().expect("addr");
        tokio::spawn(async move {
            axum::serve(listener, app).await.expect("serve");
        });
        Self { state, addr }
    }

    pub fn config(&self) -> DokployConfig {
        let mut config = DokployConfig::new(format!("http://{}/api", self.addr), API_KEY);
        config.timeout = Duration::from_millis(300);
        config
    }

    pub fn client(&self) -> Dokploy<HttpTransport> {
        fast(Dokploy::new(HttpTransport::new(self.config())))
    }

    pub fn fault(&self, hit: &str, faults: &[Fault]) {
        self.state
            .lock()
            .expect("state")
            .faults
            .entry(hit.to_owned())
            .or_default()
            .extend(faults.iter().copied());
    }

    pub fn with<R>(&self, read: impl FnOnce(&mut FakeState) -> R) -> R {
        read(&mut self.state.lock().expect("state"))
    }

    pub fn add_project(&self, name: &str) -> String {
        self.with(|state| {
            let id = state.id("project");
            state
                .projects
                .push(json!({ "projectId": id, "name": name }));
            id
        })
    }

    pub fn add_environment(&self, project_id: &str) -> String {
        self.with(|state| {
            let id = state.id("env");
            state.environments.push(json!({ "environmentId": id, "projectId": project_id, "name": "Production", "isDefault": true }));
            id
        })
    }

    pub fn add_application(&self, environment_id: &str, name: &str, extra: Value) -> String {
        self.with(|state| {
            let id = state.id("app");
            let mut row = json!({
                "applicationId": id,
                "environmentId": environment_id,
                "name": name,
                "appName": format!("{name}-abc123"),
                "applicationStatus": "done",
                "env": "",
                "buildArgs": "",
                "sourceType": "github",
            });
            if let (Some(row), Some(extra)) = (row.as_object_mut(), extra.as_object()) {
                row.extend(extra.clone());
            }
            state.applications.push(row);
            id
        })
    }
}

/// Short delays so the tests run fast; the policy is the production policy otherwise.
pub fn fast<T: Transport>(client: Dokploy<T>) -> Dokploy<T> {
    client
        .with_retry(RetryPolicy {
            attempts: 3,
            base_delay: Duration::from_millis(10),
            max_retry_after: Duration::from_millis(50),
        })
        .with_reconcile(ReconcilePolicy {
            polls: 3,
            interval: Duration::from_millis(20),
        })
}

/// Wraps a transport and fails the first `before_send` POST requests as if the connection
/// was refused, so nothing reached Dokploy.
pub struct Refusing<T> {
    pub inner: T,
    pub before_send: std::sync::atomic::AtomicU32,
}

impl<T: Transport> Transport for Refusing<T> {
    async fn send(&self, request: &ApiRequest) -> Result<ApiResponse, TransportError> {
        use std::sync::atomic::Ordering;
        let left = self.before_send.load(Ordering::SeqCst);
        if request.method == mso_infra::dokploy::Method::Post
            && left > 0
            && self
                .before_send
                .compare_exchange(left, left - 1, Ordering::SeqCst, Ordering::SeqCst)
                .is_ok()
        {
            return Err(TransportError::BeforeSend);
        }
        self.inner.send(request).await
    }
}

fn query(uri: &axum::http::Uri, key: &str) -> String {
    uri.query()
        .unwrap_or("")
        .split('&')
        .filter_map(|pair| pair.split_once('='))
        .find(|(name, _)| *name == key)
        .map(|(_, value)| value.to_owned())
        .unwrap_or_default()
}

fn ok(body: Value) -> Response {
    (StatusCode::OK, axum::Json(body)).into_response()
}

async fn handle(State(state): State<Shared>, request: Request) -> Response {
    if request.headers().get("x-api-key") != Some(&HeaderValue::from_static(API_KEY)) {
        return StatusCode::UNAUTHORIZED.into_response();
    }
    let method = request.method().as_str().to_owned();
    let uri = request.uri().clone();
    let path = uri.path().trim_start_matches("/api").to_owned();
    let bytes = to_bytes(request.into_body(), 1 << 20)
        .await
        .unwrap_or_default();
    let body: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
    let hit = format!("{method} {path}");

    let fault = {
        let mut guard = state.lock().expect("state");
        guard.hits.push(hit.clone());
        guard.faults.get_mut(&hit).and_then(VecDeque::pop_front)
    };
    match fault {
        Some(Fault::Reject(status)) => return status_only(status),
        Some(Fault::Throttle(seconds)) => {
            let mut response = status_only(429);
            response.headers_mut().insert(
                "retry-after",
                HeaderValue::from_str(&seconds.to_string()).expect("header"),
            );
            return response;
        }
        _ => {}
    }
    let response = apply(&state, &method, &path, &uri, &body);
    match fault {
        Some(Fault::ApplyThen(status)) => status_only(status),
        Some(Fault::ApplyThenHang) => {
            tokio::time::sleep(Duration::from_secs(2)).await;
            response
        }
        _ => response,
    }
}

fn status_only(status: u16) -> Response {
    let mut response = Response::new(Body::from("{}"));
    *response.status_mut() = StatusCode::from_u16(status).expect("status");
    response
}

fn set_fields(row: &mut Value, body: &Value, keys: &[&str]) {
    if let (Some(row), Some(body)) = (row.as_object_mut(), body.as_object()) {
        for key in keys {
            if let Some(value) = body.get(*key) {
                row.insert((*key).to_owned(), value.clone());
            }
        }
    }
}

fn apply(
    state: &Shared,
    method: &str,
    path: &str,
    uri: &axum::http::Uri,
    body: &Value,
) -> Response {
    let mut s = state.lock().expect("state");
    match (method, path) {
        ("GET", "/project.all") => ok(Value::Array(s.projects.clone())),
        ("POST", "/project.create") => {
            let id = s.id("project");
            s.projects
                .push(json!({ "projectId": id, "name": body["name"] }));
            ok(json!({ "projectId": id }))
        }
        ("GET", "/environment.byProjectId") => {
            let project_id = query(uri, "projectId");
            let rows: Vec<Value> = s
                .environments
                .iter()
                .filter(|env| env["projectId"] == project_id.as_str())
                .map(|env| {
                    let mut env = env.clone();
                    let apps: Vec<Value> = s
                        .applications
                        .iter()
                        .filter(|app| app["environmentId"] == env["environmentId"])
                        .cloned()
                        .collect();
                    env["applications"] = Value::Array(apps);
                    env
                })
                .collect();
            ok(Value::Array(rows))
        }
        ("POST", "/environment.create") => {
            let id = s.id("env");
            s.environments.push(json!({ "environmentId": id, "projectId": body["projectId"], "name": body["name"], "isDefault": false }));
            ok(json!({ "environmentId": id }))
        }
        ("POST", "/application.create") => {
            let id = s.id("app");
            s.applications.push(json!({
                "applicationId": id,
                "environmentId": body["environmentId"],
                "name": body["name"],
                "appName": format!("{}-xyz789", body["name"].as_str().unwrap_or("")),
                "sourceType": body["sourceType"],
                "env": "",
                "buildArgs": "",
            }));
            ok(json!({ "applicationId": id }))
        }
        ("GET", "/application.one") => {
            let id = query(uri, "applicationId");
            ok(s.application(&id))
        }
        ("POST", "/application.deploy") => {
            let id = s.id("deploy");
            let app = body["applicationId"].clone();
            s.deployments.insert(0, json!({ "deploymentId": id, "applicationId": app, "status": "running", "createdAt": "2026-12-21T00:00:00Z" }));
            ok(Value::Bool(true))
        }
        ("GET", "/deployment.all") => {
            let id = query(uri, "applicationId");
            let rows: Vec<Value> = s
                .deployments
                .iter()
                .filter(|row| row["applicationId"] == id.as_str())
                .cloned()
                .collect();
            ok(Value::Array(rows))
        }
        ("POST", "/application.saveEnvironment") => {
            let id = body["applicationId"].as_str().unwrap_or("").to_owned();
            if let Some(row) = s
                .applications
                .iter_mut()
                .find(|row| row["applicationId"] == id.as_str())
            {
                set_fields(
                    row,
                    body,
                    &["env", "buildArgs", "buildSecrets", "createEnvFile"],
                );
            }
            ok(Value::Bool(true))
        }
        ("POST", "/application.saveGitProvider") => {
            let id = body["applicationId"].as_str().unwrap_or("").to_owned();
            if let Some(row) = s
                .applications
                .iter_mut()
                .find(|row| row["applicationId"] == id.as_str())
            {
                set_fields(
                    row,
                    body,
                    &["customGitUrl", "customGitBranch", "customGitBuildPath"],
                );
                row["sourceType"] = json!("git");
            }
            ok(Value::Bool(true))
        }
        ("POST", "/application.saveBuildType") => {
            let id = body["applicationId"].as_str().unwrap_or("").to_owned();
            if let Some(row) = s
                .applications
                .iter_mut()
                .find(|row| row["applicationId"] == id.as_str())
            {
                set_fields(row, body, &["buildType", "dockerfile", "dockerContextPath"]);
            }
            ok(Value::Bool(true))
        }
        ("POST", "/application.saveGithubProvider") => {
            let id = body["applicationId"].as_str().unwrap_or("").to_owned();
            if let Some(row) = s
                .applications
                .iter_mut()
                .find(|row| row["applicationId"] == id.as_str())
            {
                set_fields(
                    row,
                    body,
                    &["repository", "owner", "buildPath", "githubId", "branch"],
                );
                row["sourceType"] = json!("github");
            }
            ok(Value::Bool(true))
        }
        ("GET", "/github.one") => ok(json!({ "githubId": s.github_id })),
        ("GET", "/github.getGithubRepositories") => ok(Value::Array(s.repositories.clone())),
        ("GET", "/domain.byApplicationId") => {
            let id = query(uri, "applicationId");
            let rows: Vec<Value> = s
                .domains
                .iter()
                .filter(|row| row["applicationId"] == id.as_str())
                .cloned()
                .collect();
            ok(Value::Array(rows))
        }
        ("POST", "/domain.create") => {
            let id = s.id("domain");
            s.domains.push(json!({ "domainId": id, "applicationId": body["applicationId"], "host": body["host"], "port": body["port"], "https": body["https"] }));
            ok(json!({ "domainId": id }))
        }
        ("POST", "/domain.update") => {
            let id = body["domainId"].as_str().unwrap_or("").to_owned();
            if let Some(row) = s
                .domains
                .iter_mut()
                .find(|row| row["domainId"] == id.as_str())
            {
                set_fields(row, body, &["port", "https"]);
            }
            ok(Value::Bool(true))
        }
        _ => status_only(404),
    }
}
