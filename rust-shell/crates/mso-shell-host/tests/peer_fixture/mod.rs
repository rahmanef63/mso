use mso_shell_core::http::{read_request, write_response, ParsedRequest};
use serde_json::{json, Value};
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpListener, TcpStream};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

pub const ID: &str = "0123456789abcdef";

pub struct Fixture {
    process: Child,
    pub addr: SocketAddr,
    backend: SocketAddr,
    worker: Option<thread::JoinHandle<()>>,
    pub state: Arc<Mutex<State>>,
}

pub struct State {
    pub authenticated: bool,
    pub expires: Option<&'static str>,
    pub role: &'static str,
    pub owner: &'static str,
    pub bound: bool,
    pub revision: u8,
    pub sends: Vec<Value>,
    pub reads: usize,
    pub submitted: Value,
    pub task: Value,
}

impl State {
    fn handle(&mut self, req: ParsedRequest) -> Value {
        assert_eq!(req.cookie.as_deref(), Some("session=fixture"));
        assert!(req.authorization.is_none());
        match (req.method.as_str(), req.target.as_str()) {
            ("GET", "/api/auth/me") => json!({
                "authenticated": self.authenticated, "role": self.role, "deviceId": self.owner
            }),
            ("GET", "/api/v1/a2a?action=list") => json!({"agents": [
                {"id": ID,"alias":"alpha","updatedAt":format!("v{}",self.revision),
                 "card":{"name":"Peer","requiresAuthentication":true},
                 "credentialProfileId":"cred_test"},
                {"id":"0123456789abcdee","alias":"unbound","updatedAt":"v1",
                 "card":{"name":"Unbound","requiresAuthentication":false}}
            ]}),
            ("GET", "/api/v1/a2a?action=credentials") => json!({"credentials":[
                {"id":"cred_test","agentId":if self.bound { ID } else { "other" },
                 "kind":"bearer", "expiresAt":self.expires}
            ]}),
            ("POST", "/api/v1/a2a") => {
                self.sends.push(serde_json::from_slice(&req.body).unwrap());
                self.submitted.clone()
            }
            ("GET", "/api/v1/a2a?action=task&target=0123456789abcdef&taskId=task_1&historyLength=1") => {
                self.reads += 1;
                self.task.clone()
            }
            _ => panic!("unexpected upstream action"),
        }
    }
}

impl Fixture {
    pub fn launch() -> Self {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let backend = listener.local_addr().unwrap();
        let state = Arc::new(Mutex::new(State {
            authenticated: true,
            expires: None,
            role: "owner",
            owner: "owner1",
            bound: true,
            revision: 1,
            sends: vec![],
            reads: 0,
            submitted: json!({"response":{"task":{
                "id":"task_1","status":{"state":"TASK_STATE_SUBMITTED"}
            }}}),
            task: json!({"id":"task_1","status":{"state":"TASK_STATE_COMPLETED",
                "message":{"role":"ROLE_AGENT","parts":[{"text":"done"}]}}}),
        }));
        let shared = state.clone();
        let worker = thread::spawn(move || {
            for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let Ok(req) = read_request(&mut stream, 160 * 1024) else { break };
                let result = shared.lock().unwrap().handle(req);
                let data = result.to_string();
                let (status, mime) = if result.is_null() {
                    (502, "text/plain")
                } else {
                    (200, "application/json")
                };
                write_response(&mut stream, status, mime, &[], data.as_bytes()).unwrap();
            }
        });
        let mut process = Command::new(env!("CARGO_BIN_EXE_mso-shell-host"))
            .env_clear()
            .args(["--assets", "tests", "--port", "0", "--api-origin", &format!("http://{backend}")])
            .stdout(Stdio::piped())
            .spawn().unwrap();
        let mut line = String::new();
        BufReader::new(process.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let addr = line.trim().strip_prefix("MSO_RUST_SHELL_READY http://").unwrap().parse().unwrap();
        Self { process, addr, backend, worker: Some(worker), state }
    }

    pub fn grant(&self) -> Value {
        let (status, response) = call(self.addr, "GET", AUTH, "");
        assert_eq!(status, 200);
        let peers = &response["peers"];
        assert_eq!(peers[0]["id"], ID);
        assert_eq!(peers[0]["alias"], "alpha");
        assert_eq!(peers[0]["available"], true);
        assert!(!response.to_string().contains("cred_test"));
        assert_eq!(peers[1]["available"], false);
        assert!(peers[1].get("grant").is_none());
        assert_eq!(peers[0]["grant"].as_str().unwrap().len(), 32);
        peers[0]["grant"].clone()
    }
}

impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = self.process.kill();
        let _ = self.process.wait();
        let _ = TcpStream::connect(self.backend);
        let result = self.worker.take().unwrap().join();
        if !thread::panicking() {
            result.unwrap();
        }
    }
}

pub const AUTH: &str = "Cookie: session=fixture\r\nSec-Fetch-Site: same-origin\r\n";

pub fn call(addr: SocketAddr, method: &str, headers: &str, body: &str) -> (u16, Value) {
    let mut stream = TcpStream::connect(addr).unwrap();
    stream.set_read_timeout(Some(Duration::from_secs(5))).unwrap();
    let wire = format!("{method} /api/v1/alfa/peers HTTP/1.1\r\nHost: {addr}\r\n{headers}\
        Content-Type: application/json\r\nContent-Length: {}\r\n\r\n{body}", body.len());
    stream.write_all(wire.as_bytes()).unwrap();
    let mut response = String::new();
    stream.read_to_string(&mut response).unwrap();
    let (head, json) = response.split_once("\r\n\r\n").unwrap();
    assert!(head.contains("Cache-Control: no-store"));
    let status = head.split_ascii_whitespace().nth(1).unwrap().parse().unwrap();
    (status, serde_json::from_str(json).unwrap())
}

pub fn post(addr: SocketAddr, data: &Value) -> (u16, Value) {
    call(addr, "POST", AUTH, &data.to_string())
}
