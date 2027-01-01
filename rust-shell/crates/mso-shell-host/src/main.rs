mod peers;
#[cfg(target_os = "linux")]
mod update_restart;

use mso_shell_core::assets::AssetRoot;
use mso_shell_core::fs_files::FileReads;
use mso_shell_core::managed::ManagedHostConfig;
use mso_shell_core::origin::parse_loopback_origin;
use mso_shell_core::ownership::{
    native_files_by_default, native_metrics_by_default, native_session_by_default,
};
use mso_shell_core::server::{
    start_loopback_server_with, HostHandlers, NativeHandler, ServerConfig,
};
use std::env;
use std::fs;
use std::io::{self, Write};
use std::path::PathBuf;
use std::process;
use std::sync::Arc;
use std::thread;
use std::time::Duration;

fn usage() -> ! {
    eprintln!(
        "Usage: mso-shell-host [--assets <dir>] [--port <u16>] [--api-origin <loopback-url>] [--managed-host-template <tpl>] [--no-native-metrics] [--no-native-session] [--no-native-files] [--native-worker-build <build-id>] [--native-changelog] [--session-env <file>] [--native-fs-root <dir>]\n\
         On Linux the host answers /api/v1/sys/stats and /api/v1/sys/processes itself; --no-native-metrics forwards them to Bun.\n\
         It also answers GET /api/auth/me with the session settings in --session-env; --no-native-session forwards it to Bun.\n\
         It reads files itself (/api/v1/fs/read, usage, list, search and raw) once Bun has checked the session; --no-native-files forwards them to Bun.\n\
         Defaults: --assets frontend/svelte/build --port 4174 --session-env .env.local (env: MSO_SVELTE_API_ORIGIN, NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE)"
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
    let mut native_session = native_session_by_default();
    let mut worker = None;
    let mut changelog = false;
    let mut native_files = native_files_by_default();
    let mut session_env = PathBuf::from(".env.local");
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
            "--no-native-session" => native_session = false,
            "--no-native-files" => native_files = false,
            "--native-changelog" => {
                changelog = cfg!(target_os = "linux") && mso_shell_core::ownership::owner_of(mso_shell_core::changelog::PATH)
                    == mso_shell_core::ownership::Owner::Rust;
            }
            "--native-worker-build" => {
                let build_id = args.next().unwrap_or_else(|| usage());
                worker = Some(Arc::new(mso_shell_core::service_worker::response(&build_id)
                    .unwrap_or_else(|| usage())));
            }
            "--session-env" => session_env = args.next().unwrap_or_else(|| usage()).into(),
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
    let auth_me = (native_session && api_origin.is_some()).then(|| session_handler(session_env)).flatten();
    let files = api_origin.clone().filter(|_| native_files).map(|bun| Arc::new(FileReads::new(Some(bun))));
    if worker.is_some() && mso_shell_core::ownership::owner_of(mso_shell_core::service_worker::PATH)
        != mso_shell_core::ownership::Owner::Rust {
        worker = None;
    }
    let managed_hosts = ManagedHostConfig::from_template(managed_host_template.as_deref())
        .with_embeds(
            env::var("CAMOUFOX_VIEWER_ORIGIN").ok().as_deref(),
            env::var("N8N_PUBLIC_URL").ok().as_deref(),
        );

    let server = start_loopback_server_with(ServerConfig {
        port,
        assets,
        api_origin,
        managed_hosts,
        native_metrics,
        native_fs_root,
    }, HostHandlers { peers: Some(peers::handler()), auth_me, files, worker, changelog })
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

/// The session check for `GET /api/auth/me`. It hands every request it cannot decide to Bun,
/// so missing or unusual settings cost a forward and never a sign-in.
#[cfg(target_os = "linux")]
fn session_handler(env_file: PathBuf) -> Option<Arc<NativeHandler>> {
    let home = env::var("HOME").ok().map(PathBuf::from).filter(|home| home.is_absolute())?;
    let source = mso_session::SessionSource::new(&home.join(".mso"), Some(env_file), |name| env::var(name).ok());
    if let Some(reason) = source.unavailable() {
        eprintln!("mso-shell-host: Bun answers /api/auth/me for now: {reason}");
    }
    Some(Arc::new(move |request| mso_session::respond(&source, request)))
}

#[cfg(not(target_os = "linux"))]
fn session_handler(_env_file: PathBuf) -> Option<Arc<NativeHandler>> {
    None
}
