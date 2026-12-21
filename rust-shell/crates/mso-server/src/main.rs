//! `mso-server`: loopback-only development binary for the Rust port.
//!
//! Not wired into any install yet. Port 4006 by default (`MSO_SERVER_PORT`), next to Bun
//! on 4005, so recordings and shadow runs can compare the two side by side.

use std::net::SocketAddr;
use std::sync::Arc;

use mso_server::config::{mso_home, RuntimeInfo};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let port = std::env::var("MSO_SERVER_PORT")
        .ok()
        .and_then(|value| value.parse::<u16>().ok())
        .unwrap_or(4006);
    let address = SocketAddr::from(([127, 0, 0, 1], port));
    let home = mso_home()?;
    let runtime = Arc::new(RuntimeInfo::from_env());
    let listener = tokio::net::TcpListener::bind(address).await?;
    eprintln!("mso-server on http://{address} (state {})", home.display());
    axum::serve(listener, mso_server::app(runtime))
        .with_graceful_shutdown(async {
            let _ = tokio::signal::ctrl_c().await;
        })
        .await?;
    Ok(())
}
