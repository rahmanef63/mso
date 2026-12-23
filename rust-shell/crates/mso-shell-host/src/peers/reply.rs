use super::{Result, INVALID_REPLY};
use serde::{Deserialize, Serialize};

#[derive(Deserialize)]
pub(super) struct Envelope {
    response: PeerResponse,
}

#[derive(Deserialize)]
struct PeerResponse {
    task: Option<Task>,
    message: Option<Message>,
}

#[derive(Deserialize)]
pub(super) struct Task {
    id: String,
    status: Status,
    #[serde(default)]
    artifacts: Vec<Artifact>,
}

#[derive(Deserialize)]
struct Status {
    state: String,
    message: Option<Message>,
}

#[derive(Deserialize)]
struct Message {
    role: String,
    parts: Vec<Part>,
}

#[derive(Deserialize)]
struct Artifact {
    parts: Vec<Part>,
}

#[derive(Deserialize)]
struct Part {
    text: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Receipt {
    state: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub task_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    text: Option<String>,
}

impl Receipt {
    pub fn terminal(&self) -> bool {
        matches!(self.state.as_str(), "TASK_STATE_COMPLETED" | "TASK_STATE_FAILED"
            | "TASK_STATE_CANCELED" | "TASK_STATE_REJECTED" | "MESSAGE")
    }
}

fn extract(parts: impl Iterator<Item = Part>) -> Result<Option<String>> {
    let mut text = String::new();
    for part in parts.filter_map(|p| p.text) {
        if text.len() + part.len() > 64 * 1024 {
            return Err(INVALID_REPLY);
        }
        text.push_str(&part);
    }
    Ok((!text.trim().is_empty()).then_some(text))
}

impl Message {
    fn text(self) -> Result<Option<String>> {
        if self.role != "ROLE_AGENT" {
            return Err(INVALID_REPLY);
        }
        extract(self.parts.into_iter())
    }
}

impl Envelope {
    pub fn receipt(self) -> Result<Receipt> {
        match (self.response.task, self.response.message) {
            (Some(task), None) => task.receipt(None),
            (None, Some(message)) => Ok(Receipt {
                state: "MESSAGE".to_string(),
                task_id: None,
                text: Some(message.text()?.ok_or(INVALID_REPLY)?),
            }),
            _ => Err(INVALID_REPLY),
        }
    }
}

impl Task {
    pub fn receipt(self, expected_id: Option<&str>) -> Result<Receipt> {
        let state = self.status.state;
        if !(1..=160).contains(&self.id.len())
            || !self.id.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-'))
            || expected_id.is_some_and(|id| id != self.id)
            || !matches!(state.as_str(),
                "TASK_STATE_SUBMITTED" | "TASK_STATE_WORKING" | "TASK_STATE_COMPLETED"
                | "TASK_STATE_FAILED" | "TASK_STATE_CANCELED" | "TASK_STATE_REJECTED"
                | "TASK_STATE_INPUT_REQUIRED" | "TASK_STATE_AUTH_REQUIRED")
        {
            return Err(INVALID_REPLY);
        }
        let mut text = self.status.message.map(Message::text).transpose()?.flatten();
        if text.is_none() && state == "TASK_STATE_COMPLETED" {
            text = extract(self.artifacts.into_iter().flat_map(|a| a.parts))?;
        }
        Ok(Receipt { state, task_id: Some(self.id), text })
    }
}
