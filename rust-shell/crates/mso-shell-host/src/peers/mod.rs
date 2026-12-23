mod grants;
mod registry;
mod reply;

use grants::Grants;
use mso_shell_core::{
    origin::HostOrigin,
    proxy::{forward_api_request, ForwardRequest, ProxyResponse},
    server::PeerHandler,
};
use serde::{de::DeserializeOwned, Deserialize};
use serde_json::{json, Value};
use std::sync::Arc;

#[derive(Clone, Copy, Debug, PartialEq)]
struct Failure(u16, &'static str);
type Result<T> = std::result::Result<T, Failure>;
const BAD_REQUEST: Failure = Failure(400, "invalid_peer_request");
const UNAVAILABLE: Failure = Failure(503, "peer_unavailable");
const INVALID_REPLY: Failure = Failure(502, "invalid_peer_reply");
const STALE: Failure = Failure(409, "peer_grant_invalid");

#[derive(Deserialize)]
#[serde(untagged, deny_unknown_fields, rename_all_fields = "camelCase")]
enum Action {
    Send { peer_id: String, grant: String, consent: bool, message: String },
    Read { peer_id: String, grant: String, task_id: String },
}

pub fn handler() -> Arc<PeerHandler> {
    let grants = Grants::default();
    Arc::new(move |upstream, request| {
        let client = Client { upstream, request };
        let (status, data) = match client.handle(&grants) {
            Ok(value) => (200, value),
            Err(Failure(status, error)) => (status, json!({ "error": error })),
        };
        ProxyResponse {
            status,
            content_type: "application/json; charset=utf-8".into(),
            body: data.to_string().into_bytes(),
            extra_headers: Vec::new(),
        }
    })
}

struct Client<'a> {
    upstream: &'a HostOrigin,
    request: &'a ForwardRequest<'a>,
}

fn json_type(value: &str) -> bool {
    value.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json")
}

impl Client<'_> {
    fn handle(&self, grants: &Grants) -> Result<Value> {
        let request = self.request;
        if !self.upstream.is_loopback() || self.upstream.scheme != "http" {
            return Err(UNAVAILABLE);
        }
        if request.cookie.is_none() || request.authorization.is_some() {
            return Err(Failure(401, "session_required"));
        }
        if request.sec_fetch_site.is_some_and(|s| s != "same-origin" && s != "none")
            || (request.method == "POST" && request.sec_fetch_site != Some("same-origin")
                && request.origin.is_none())
        {
            return Err(Failure(403, "cross_origin_blocked"));
        }
        let action = match request.method {
            "GET" => None,
            "POST" if request.content_type.is_some_and(json_type) => {
                if request.body.iter().find(|b| !b.is_ascii_whitespace()) != Some(&b'{') {
                    return Err(BAD_REQUEST);
                }
                let action = serde_json::from_slice(request.body).map_err(|_| BAD_REQUEST)?;
                if let Action::Send { consent, ref message, .. } = action {
                    if !consent {
                        return Err(Failure(403, "peer_consent_required"));
                    }
                    if message.trim().is_empty() {
                        return Err(BAD_REQUEST);
                    }
                    if message.len() > 24 * 1024 {
                        return Err(Failure(413, "message_too_large"));
                    }
                }
                Some(action)
            }
            "POST" => return Err(BAD_REQUEST),
            _ => return Err(Failure(405, "method_not_allowed")),
        };
        let owner = self.owner()?;
        let peers = self.registry()?;
        let Some(action) = action else {
            return grants.list(&owner, peers);
        };
        let (id, key) = match &action {
            Action::Send { peer_id, grant, .. } | Action::Read { peer_id, grant, .. } => {
                (peer_id, grant)
            }
        };
        let peer = peers.iter().find(|p| &p.id == id && p.available()).ok_or(STALE)?;
        let receipt = grants.use_grant(key, &owner, peer, &action, self)?;
        let mut output = json!(receipt);
        output["peerId"] = json!(id);
        Ok(output)
    }

    // Forward only the live cockpit session to the existing MSO authority. The A2A
    // client owns discovery, credential binding, expiry, destination checks and audit.
    fn call<T: DeserializeOwned>(&self, target: &str, body: &[u8]) -> Result<T> {
        let req = ForwardRequest {
            method: if body.is_empty() { "GET" } else { "POST" },
            target,
            content_type: Some("application/json"),
            accept: Some("application/json"),
            authorization: None,
            body,
            ..*self.request
        };
        let response = forward_api_request(self.upstream, &req);
        match response.status {
            200 if json_type(&response.content_type) => {
                serde_json::from_slice(&response.body).map_err(|_| INVALID_REPLY)
            }
            401 => Err(Failure(401, "session_required")),
            403 => Err(Failure(403, "owner_role_required")),
            429 => Err(Failure(429, "too_many_requests")),
            _ => Err(UNAVAILABLE),
        }
    }

    fn send(&self, peer_id: &str, message: &str) -> Result<reply::Receipt> {
        let body = json!({
            "action": "send", "target": peer_id, "message": message, "returnImmediately": true
        });
        let result: Result<reply::Envelope> = self.call("/api/v1/a2a", body.to_string().as_bytes());
        match result {
            Ok(envelope) => envelope.receipt(),
            Err(e @ Failure(401 | 403 | 429, _)) => Err(e),
            Err(_) => Err(Failure(502, "peer_delivery_unconfirmed")),
        }
    }

    fn read(&self, peer_id: &str, task: &str) -> Result<reply::Receipt> {
        // IDs come from the validated receipt, never the browser's query string.
        let path = format!("/api/v1/a2a?action=task&target={peer_id}&taskId={task}&historyLength=1");
        let result: reply::Task = self.call(&path, &[])?;
        result.receipt(Some(task))
    }
}
