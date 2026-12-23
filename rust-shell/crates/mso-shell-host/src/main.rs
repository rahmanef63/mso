mod peers;
#[cfg(target_os = "linux")]
mod update_restart;

use mso_shell_core::assets::AssetRoot;
use mso_shell_core::managed::ManagedHostConfig;
use mso_shell_core::origin::parse_loopback_origin;
use mso_shell_core::ownership::native_metrics_by_default;
use mso_shell_core::server::{start_loopback_server_with_peers, ServerConfig};
use std::env;
use std::fs;
use std::io::{self, Write};
use std::process;
use std::thread;
use std::time::Duration;

fn usage() -> ! {
    eprintln!(
        "Usage: mso-shell-host [--assets <dir>] [--port <u16>] [--api-origin <loopback-url>] [--managed-host-template <tpl>] [--no-native-metrics] [--native-fs-root <dir>]\n\
         On Linux the host answers /api/v1/sys/stats and /api/v1/sys/processes itself; --no-native-metrics forwards them to Bun.\n\
         Defaults: --assets frontend/svelte/build --port 4174 (env: MSO_SVELTE_API_ORIGIN, NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE)"
    );
    process::exit(2);
}

fn main() {
    if env::args().nth(1).as_deref() == Some("--build-sha") {
        if env::args().len() != 2 {
            usage();
        }
        let Some(sha) = mso_shell_core::build_sha() else {
            process::exit(1)
        };
        println!("{sha}");
        return;
    }
    #[cfg(target_os = "linux")]
    if let Some(action @ ("--prepare-update-restart" | "--finish-update-restart")) =
        env::args().nth(1).as_deref()
    {
        if env::args().len() != 3 {
            usage();
        }
        let input = env::args().nth(2).unwrap_or_else(|| usage());
        if update_restart::run(action, &input).is_err() {
            eprintln!("Could not verify the checkout's Rust supervisor or complete the restart. Check mso update status.");
            process::exit(1);
        }
        return;
    }

    let mut assets_dir = String::from("frontend/svelte/build");
    let mut port: u16 = 4174;
    let mut api_origin_raw = env::var("MSO_SVELTE_API_ORIGIN")
        .ok()
        .filter(|v| !v.is_empty());
    let mut managed_host_template = env::var("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE")
        .ok()
        .filter(|v| !v.is_empty());
    let mut native_metrics: Option<bool> = None;
    let mut native_fs_root_raw: Option<String> = None;

    let mut args = env::args().skip(1);
    while let Some(flag) = args.next() {
        match flag.as_str() {
            "--assets" => assets_dir = args.next().unwrap_or_else(|| usage()),
            "--port" => {
                let raw = args.next().unwrap_or_else(|| usage());
                port = raw.parse().unwrap_or_else(|_| {
                    eprintln!("mso-shell-host: invalid --port '{raw}'");
                    process::exit(2);
                });
            }
            "--api-origin" => api_origin_raw = Some(args.next().unwrap_or_else(|| usage())),
            "--managed-host-template" => {
                managed_host_template = Some(args.next().unwrap_or_else(|| usage()));
            }
            "--native-metrics" => native_metrics = Some(true),
            "--no-native-metrics" => native_metrics = Some(false),
            "--native-fs-root" => {
                native_fs_root_raw = Some(args.next().unwrap_or_else(|| usage()));
            }
            "-h" | "--help" => usage(),
            other => {
                eprintln!("mso-shell-host: unknown argument '{other}'");
                usage();
            }
        }
    }

    let assets = AssetRoot::open(&assets_dir).unwrap_or_else(|err| {
        eprintln!("mso-shell-host: cannot open assets dir '{assets_dir}': {err}");
        process::exit(1);
    });
    let api_origin = api_origin_raw.map(|raw| {
        parse_loopback_origin(&raw).unwrap_or_else(|err| {
            eprintln!("mso-shell-host: invalid loopback API origin '{raw}': {err}");
            process::exit(2);
        })
    });
    // Bun checks the session, so a host without a Bun origin has nothing to answer.
    let native_metrics = native_metrics.unwrap_or(api_origin.is_some() && native_metrics_by_default());
    let native_fs_root = native_fs_root_raw.map(|raw| {
        let canonical = fs::canonicalize(&raw).unwrap_or_else(|err| {
            eprintln!("mso-shell-host: cannot open --native-fs-root '{raw}': {err}");
            process::exit(1);
        });
        if !canonical.is_dir() {
            eprintln!("mso-shell-host: --native-fs-root '{raw}' is not a directory");
            process::exit(1);
        }
        canonical
    });
    let managed_hosts = ManagedHostConfig::from_template(managed_host_template.as_deref());

    let server = start_loopback_server_with_peers(ServerConfig {
        port,
        assets,
        api_origin,
        managed_hosts,
        native_metrics,
        native_fs_root,
    }, Some(peers::handler()))
    .unwrap_or_else(|err| {
        eprintln!("mso-shell-host: bind failed on 127.0.0.1:{port}: {err}");
        process::exit(1);
    });

    println!("MSO_RUST_SHELL_READY http://{}", server.addr());
    let _ = io::stdout().flush();

    loop {
        thread::sleep(Duration::from_secs(60));
    }
}
