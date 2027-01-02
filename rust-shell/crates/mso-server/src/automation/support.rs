use crate::host_probe::Probe::*;
use serde::Serialize;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Timer {
    pub installed: bool,
    pub enabled: bool,
    pub active: bool,
    next_run: Option<String>,
}

pub(super) async fn timer() -> Timer {
    let (installed, enabled, active) =
        tokio::join!(TimerLoad.run(), TimerEnabled.run(), TimerActive.run());
    if installed.as_deref() != Some("loaded") {
        return Timer::default();
    }
    Timer {
        installed: true,
        enabled: enabled.as_deref() == Some("enabled"),
        active: active.as_deref() == Some("active"),
        next_run: TimerNext
            .run()
            .await
            .filter(|raw| !raw.is_empty() && raw != "n/a"),
    }
}

// The first refusal is observable. A missing system manager falls back to
// setsid support on Linux. An installed service with bad policy does not.
pub(super) async fn reason() -> Result<Option<String>, ()> {
    let Some(branch) = Branch.run().await else {
        return Ok(Some("could not determine the checkout branch".into()));
    };
    if branch != "main" {
        let current = if branch.is_empty() {
            "detached HEAD"
        } else {
            &branch
        };
        return Ok(Some(format!(
            "software updates require the checkout to be on main (current: {current})"
        )));
    }
    if Manager.run().await.is_none() {
        return Ok(Setsid.run().await.is_none().then(||"Automatic restart is unavailable on this host. Run mso update from a terminal; version checks still work.".into()));
    }
    let (state, user, restart) =
        tokio::join!(ServiceLoad.run(), ServiceUser.run(), ServiceRestart.run());
    if state.as_deref() != Some("loaded") {
        return Ok(Some(
            "mso.service is not installed; run mso update from a terminal for this host.".into(),
        ));
    }
    if matches!(restart.as_deref(), None | Some("no")) {
        return Ok(Some("mso.service has no automatic restart policy; refusing to stop the running process during self-update".into()));
    }
    // Bun 1.4 os.userInfo().username uses USER, or "unknown" if unset.
    // Display-only compatibility. Authorization already used the live device role.
    let owner = match std::env::var("USER") {
        Ok(name) => name,
        Err(std::env::VarError::NotPresent) => "unknown".into(),
        Err(_) => return Err(()),
    };
    if user.as_ref() != Some(&owner) {
        let actual = user
            .as_deref()
            .filter(|s| !s.is_empty())
            .unwrap_or("an unknown user");
        return Ok(Some(format!(
            "mso.service runs as {actual}, not {owner}; refusing a cross-user update"
        )));
    }
    Ok(None)
}
