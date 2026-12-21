use std::fmt;
use std::net::SocketAddr;
use std::time::Duration;

use reqwest::header::{HeaderMap, HeaderValue, ACCEPT, CONTENT_TYPE, RETRY_AFTER};
use reqwest::{redirect, Client, Url};
use serde_json::Value;

use super::transport::{ApiRequest, ApiResponse, Method, Transport, TransportError};
use crate::net::{is_forbidden_address, is_loopback_host};

/// Request timeout of the TypeScript client (`lib/infra/http.ts`).
pub const DEFAULT_TIMEOUT: Duration = Duration::from_secs(15);
/// Largest response body read (`MAX_RESPONSE_BYTES` in `lib/infra/http.ts`).
pub const MAX_RESPONSE_BYTES: usize = 1024 * 1024;

/// Dokploy connection values from the private provider store.
#[derive(Clone)]
pub struct DokployConfig {
    /// Base API URL, for example `http://127.0.0.1:3000/api`.
    pub api_url: String,
    pub api_key: String,
    pub timeout: Duration,
}

impl DokployConfig {
    pub fn new(api_url: impl Into<String>, api_key: impl Into<String>) -> Self {
        Self {
            api_url: api_url.into(),
            api_key: api_key.into(),
            timeout: DEFAULT_TIMEOUT,
        }
    }
}

impl fmt::Debug for DokployConfig {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("DokployConfig")
            .field("api_url", &self.api_url)
            .field("api_key", &"<redacted>")
            .field("timeout", &self.timeout)
            .finish()
    }
}

/// HTTP transport with the same limits as the TypeScript client: no redirects, a 1 MB
/// response cap, and DNS pinned to a checked public address unless the host is loopback.
#[derive(Debug, Clone)]
pub struct HttpTransport {
    config: DokployConfig,
}

impl HttpTransport {
    pub fn new(config: DokployConfig) -> Self {
        Self { config }
    }

    fn headers(&self) -> Result<HeaderMap, TransportError> {
        let mut headers = HeaderMap::new();
        let mut key = HeaderValue::from_str(&self.config.api_key)
            .map_err(|_| TransportError::NotConfigured)?;
        key.set_sensitive(true);
        headers.insert("x-api-key", key);
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        Ok(headers)
    }

    async fn client_for(&self, url: &Url) -> Result<Client, TransportError> {
        let builder = Client::builder()
            .redirect(redirect::Policy::none())
            .timeout(self.config.timeout)
            .no_proxy();
        let host = url.host_str().ok_or(TransportError::NotConfigured)?;
        if is_loopback_host(host) {
            return builder.build().map_err(|_| TransportError::BeforeSend);
        }
        let port = url
            .port_or_known_default()
            .ok_or(TransportError::NotConfigured)?;
        let bare = host.trim_start_matches('[').trim_end_matches(']');
        let addresses: Vec<SocketAddr> = tokio::net::lookup_host((bare, port))
            .await
            .map_err(|_| TransportError::BeforeSend)?
            .collect();
        if addresses.is_empty() || addresses.iter().any(|addr| is_forbidden_address(addr.ip())) {
            return Err(TransportError::Refused);
        }
        builder
            .resolve_to_addrs(bare, &addresses)
            .build()
            .map_err(|_| TransportError::BeforeSend)
    }
}

fn classify(error: &reqwest::Error) -> TransportError {
    if error.is_timeout() {
        TransportError::Timeout
    } else if error.is_connect() || error.is_builder() {
        TransportError::BeforeSend
    } else {
        TransportError::AfterSend
    }
}

impl Transport for HttpTransport {
    async fn send(&self, request: &ApiRequest) -> Result<ApiResponse, TransportError> {
        if self.config.api_url.is_empty() || self.config.api_key.is_empty() {
            return Err(TransportError::NotConfigured);
        }
        let url = Url::parse(&format!("{}{}", self.config.api_url, request.endpoint))
            .map_err(|_| TransportError::NotConfigured)?;
        if !matches!(url.scheme(), "http" | "https")
            || !url.username().is_empty()
            || url.password().is_some()
        {
            return Err(TransportError::Refused);
        }
        let client = self.client_for(&url).await?;
        let mut builder = match request.method {
            Method::Get => client.get(url),
            Method::Post => client.post(url),
        }
        .headers(self.headers()?);
        if let Some(body) = &request.body {
            builder =
                builder.body(serde_json::to_vec(body).map_err(|_| TransportError::BeforeSend)?);
        }
        let read = async {
            let mut response = builder.send().await.map_err(|error| classify(&error))?;
            let status = response.status().as_u16();
            let retry_after = response
                .headers()
                .get(RETRY_AFTER)
                .and_then(|value| value.to_str().ok())
                .and_then(|value| value.trim().parse::<u64>().ok())
                .map(Duration::from_secs);
            if response
                .content_length()
                .is_some_and(|len| len > MAX_RESPONSE_BYTES as u64)
            {
                return Err(TransportError::AfterSend);
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = response.chunk().await.map_err(|error| classify(&error))? {
                bytes.extend_from_slice(&chunk);
                if bytes.len() > MAX_RESPONSE_BYTES {
                    return Err(TransportError::AfterSend);
                }
            }
            let text = String::from_utf8_lossy(&bytes);
            let body = if text.is_empty() {
                Value::Null
            } else {
                serde_json::from_str(&text).unwrap_or_else(|_| Value::String(text.into_owned()))
            };
            Ok(ApiResponse {
                status,
                body,
                retry_after,
            })
        };
        tokio::time::timeout(self.config.timeout, read)
            .await
            .unwrap_or(Err(TransportError::Timeout))
    }
}
