//! `mso-server`: loopback-only development binary for the Rust port.
//!
//! Not wired into any install yet. Port 4006 by default (`MSO_SERVER_PORT`), next to Bun
//! on 4005, so recordings and shadow runs can compare the two side by side. Bun still
//! checks sessions for host metrics, and answers `GET /api/auth/me` where only it can, at
//! `MSO_BUN_ORIGIN` (a loopback origin, port 4005 by default).

use std::net::SocketAddr;
use std::sync::Arc;

use mso_server::config::{mso_home, RuntimeInfo};
use mso_session::SessionSource;
use mso_shell_core::origin::parse_loopback_origin;

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = std::env::var("MSO_SERVER_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(4006);
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    #[cfg(target_os = "linux")]
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--dev-shared-quota")) {
        return Ok(mso_server::packages::serve(address).await?);
    }
    if std::env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--dev-mcp-preflight")) {
        #[cfg(target_os = "linux")]
        return Ok(mso_server::paired_preflight::serve(address).await?);
        #[cfg(not(target_os = "linux"))]
        return Err("paired preflight requires Linux".into());
    }
    let home = mso_home()?;
    let runtime = Arc::new(RuntimeInfo::from_env());
    let bun = std::env::var("MSO_BUN_ORIGIN")
        .ok()
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "http://127.0.0.1:4005".to_owned());
    let bun = parse_loopback_origin(&bun)
        .map_err(|error| format!("MSO_BUN_ORIGIN must be a loopback origin: {error}"))?;
    let sessions = SessionSource::new(&home, None, |name| std::env::var(name).ok());
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("mso-server on http://{address} (state {})", home.display());
    axum::serve(
        listener,
        mso_server::app(runtime, Some(bun), Arc::new(sessions)),
    )
    .with_graceful_shutdown(async {
        let _ = tokio::signal::ctrl_c().await;
    })
    .await?;
    Ok(())
}
