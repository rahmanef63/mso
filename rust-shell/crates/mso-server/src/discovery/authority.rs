//! The loopback development listener never dispatches to app or viewer upstreams.
use mso_shell_core::managed::{HostClass, ManagedHostConfig};
use reqwest::Url;
use std::{env, path::PathBuf};

fn hostname(url: &Url) -> Option<&str> {
    url.host_str().map(|s| s.trim_end_matches('.'))
}

fn viewer_host(cockpit: Option<&str>, template: &str) -> Option<String> {
    if let Some(viewer) = env::var("CAMOUFOX_VIEWER_ORIGIN")
        .ok()
        .and_then(|s| Url::parse(s.trim()).ok())
        .filter(|url| {
            url.scheme() == "https"
                && url.username().is_empty()
                && url.password().is_none()
                && url.port().is_none()
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
                && hostname(url) != cockpit
        })
    {
        return hostname(&viewer).map(str::to_owned);
    }
    let parent = template
        .split_once("{id}")
        .map(|(_, tail)| tail.trim_start_matches(['.', '-']));
    let host = cockpit.or_else(|| parent.filter(|s| s.contains('.')))?;
    let (_, rest) = host.split_once('.')?;
    let name = format!("camoufox.{rest}");
    (rest.contains('.') && name != host).then_some(name)
}

fn registry_possible() -> bool {
    if let Some(raw) = env::var_os("MSO_SURFACE_APPS_JSON") {
        return !raw.is_empty();
    }
    if env::var_os("MSO_SURFACE_APPS_FILE").is_some() {
        return true;
    }
    env::var_os("HOME").map(PathBuf::from).is_none_or(|home| {
        home.join(".mso/surface-apps.json")
            .try_exists()
            .unwrap_or(true)
    })
}

pub(super) enum Authority {
    Cockpit,
    Viewer,
    Reserved,
}

pub(super) fn classify(host: Option<&str>) -> Authority {
    let Some(host) = host else {
        return Authority::Cockpit;
    };
    let template = env::var("NEXT_PUBLIC_MANAGED_APP_HOST_TEMPLATE").unwrap_or_default();
    let hosts = ManagedHostConfig::from_template(Some(&template));
    let cockpit = env::var("OS_PUBLIC_ORIGIN")
        .ok()
        .and_then(|s| Url::parse(s.trim()).ok());
    let name = host.split(':').next().unwrap_or("").trim_end_matches('.');
    if viewer_host(cockpit.as_ref().and_then(hostname), template.trim())
        .is_some_and(|v| name.eq_ignore_ascii_case(&v))
    {
        return Authority::Viewer;
    }
    if hosts.classify_host(Some(host)) != HostClass::Cockpit {
        return Authority::Reserved;
    }
    // Only Bun resolves session apps from the owner registry. Do not expose
    // cockpit metadata on ambiguous alternate hosts or read that registry here.
    if let Some(url) = cockpit.filter(|u| u.scheme() == "https") {
        let authority = url.origin().ascii_serialization();
        if !authority
            .trim_start_matches("https://")
            .eq_ignore_ascii_case(host)
            && registry_possible()
        {
            return Authority::Reserved;
        }
    }
    Authority::Cockpit
}
