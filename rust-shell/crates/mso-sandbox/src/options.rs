//! Command line: `mso-sandbox --profile <owner|agent> [options] -- <command> [args...]`.
//! Only paths and names are passed; never a secret.

use std::path::PathBuf;

use mso_credential_policy::Profile;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Options {
    pub profile: Profile,
    pub home: PathBuf,
    pub app_dir: Option<PathBuf>,
    pub mso_home: Option<PathBuf>,
    pub hide: Vec<PathBuf>,
    pub allow_env: Vec<String>,
    pub cwd: Option<PathBuf>,
    /// Owner profile only: run without namespaces when the kernel refuses them.
    pub allow_unconfined: bool,
    pub command: Vec<String>,
}

pub const USAGE: &str = "usage: mso-sandbox --profile <owner|agent> [--home DIR] [--app-dir DIR] \
[--mso-home DIR] [--hide PATH]... [--allow-env NAME]... [--cwd DIR] [--allow-unconfined] -- COMMAND [ARGS...]";

pub fn parse<I: IntoIterator<Item = String>>(args: I) -> Result<Options, String> {
    let mut args = args.into_iter();
    let mut profile = None;
    let mut home = std::env::var_os("HOME").map(PathBuf::from);
    let mut opts = Options {
        profile: Profile::Agent,
        home: PathBuf::new(),
        app_dir: None,
        mso_home: None,
        hide: Vec::new(),
        allow_env: Vec::new(),
        cwd: None,
        allow_unconfined: false,
        command: Vec::new(),
    };
    while let Some(arg) = args.next() {
        let mut value = |name: &str| args.next().ok_or(format!("{name} needs a value"));
        match arg.as_str() {
            "--profile" => {
                let v = value("--profile")?;
                profile = Some(Profile::parse(&v).ok_or(format!("unknown profile: {v}"))?);
            }
            "--home" => home = Some(PathBuf::from(value("--home")?)),
            "--app-dir" => opts.app_dir = Some(PathBuf::from(value("--app-dir")?)),
            "--mso-home" => opts.mso_home = Some(PathBuf::from(value("--mso-home")?)),
            "--hide" => opts.hide.push(PathBuf::from(value("--hide")?)),
            "--allow-env" => opts.allow_env.push(value("--allow-env")?),
            "--cwd" => opts.cwd = Some(PathBuf::from(value("--cwd")?)),
            "--allow-unconfined" => opts.allow_unconfined = true,
            "--" => {
                opts.command = args.by_ref().collect();
                break;
            }
            other => return Err(format!("unknown argument: {other}")),
        }
    }
    opts.profile = profile.ok_or("--profile is required")?;
    opts.home = home.ok_or("HOME is not set; pass --home")?;
    if opts.command.is_empty() {
        return Err("no command after --".into());
    }
    if opts.allow_unconfined && opts.profile == Profile::Agent {
        return Err("--allow-unconfined is not available for the agent profile".into());
    }
    Ok(opts)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parses_a_full_command_line() {
        let opts = parse(args(&[
            "--profile",
            "agent",
            "--home",
            "/home/u",
            "--app-dir",
            "/srv/mso",
            "--hide",
            "/data/snap",
            "--allow-env",
            "PROJECT_MODE",
            "--cwd",
            "/home/u/p",
            "--",
            "bash",
            "-c",
            "echo hi",
        ]))
        .unwrap();
        assert_eq!(opts.profile, Profile::Agent);
        assert_eq!(opts.home, PathBuf::from("/home/u"));
        assert_eq!(opts.hide, vec![PathBuf::from("/data/snap")]);
        assert_eq!(opts.allow_env, vec!["PROJECT_MODE".to_string()]);
        assert_eq!(opts.command, args(&["bash", "-c", "echo hi"]));
    }

    #[test]
    fn rejects_missing_profile_command_and_unconfined_agent() {
        assert!(parse(args(&["--home", "/h", "--", "true"])).is_err());
        assert!(parse(args(&["--profile", "owner", "--home", "/h"])).is_err());
        assert!(parse(args(&[
            "--profile",
            "agent",
            "--home",
            "/h",
            "--allow-unconfined",
            "--",
            "true"
        ]))
        .is_err());
        assert!(parse(args(&[
            "--profile",
            "owner",
            "--home",
            "/h",
            "--allow-unconfined",
            "--",
            "true"
        ]))
        .is_ok());
    }
}
