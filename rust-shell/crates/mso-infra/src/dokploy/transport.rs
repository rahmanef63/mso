use std::future::Future;
use std::time::Duration;

use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
}

/// One Dokploy API call. `endpoint` starts with `/` and is appended to the configured API URL.
#[derive(Debug, Clone, PartialEq)]
pub struct ApiRequest {
    pub method: Method,
    pub endpoint: String,
    pub body: Option<Value>,
}

impl ApiRequest {
    pub fn get(endpoint: impl Into<String>) -> Self {
        Self {
            method: Method::Get,
            endpoint: endpoint.into(),
            body: None,
        }
    }

    pub fn post(endpoint: impl Into<String>, body: Value) -> Self {
        Self {
            method: Method::Post,
            endpoint: endpoint.into(),
            body: Some(body),
        }
    }
}

#[derive(Debug, Clone, PartialEq)]
pub struct ApiResponse {
    pub status: u16,
    pub body: Value,
    /// Parsed `Retry-After` in seconds, when Dokploy or its proxy sent one.
    pub retry_after: Option<Duration>,
}

/// How a request failed below HTTP.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TransportError {
    /// Nothing reached Dokploy: name resolution or the connection failed. Safe to send again.
    BeforeSend,
    /// The connection broke after the request may have been sent, or the response could not be read.
    AfterSend,
    /// No complete response within the request timeout. The request may have been processed.
    Timeout,
    /// The configured address is not allowed. Never retried.
    Refused,
    /// No API URL or key.
    NotConfigured,
}

/// Sends one request. The production implementation is [`super::HttpTransport`]; tests
/// can wrap it to inject failures.
pub trait Transport: Send + Sync {
    fn send(
        &self,
        request: &ApiRequest,
    ) -> impl Future<Output = Result<ApiResponse, TransportError>> + Send;
}
