use super::*;
use std::fs;
use std::os::unix::fs::{symlink, PermissionsExt as _};
use std::path::PathBuf;

/// A home with `projects` as its only read root, removed again afterwards.
struct Home(PathBuf);

impl Home {
    fn new(name: &str) -> Self {
        let dir = std::env::temp_dir().join(format!("mso-fs-files-{}-{name}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("projects/app")).unwrap();
        fs::create_dir_all(dir.join(".mso")).unwrap();
        fs::write(dir.join("projects/app/a.txt"), "hello").unwrap();
        fs::write(dir.join(".mso/auth-devices.json"), "{}").unwrap();
        fs::write(dir.join("outside.txt"), "outside").unwrap();
        Self(dir.canonicalize().unwrap())
    }

    fn text(&self) -> &str {
        self.0.to_str().unwrap()
    }

    fn policy(&self, roots: &[&str]) -> FilePolicy {
        FilePolicy::new(self.text(), "/", roots.iter().map(|root| format!("{}/{root}", self.text())).collect())
    }
}

impl Drop for Home {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn outcome(result: Result<String, FileError>) -> String {
    match result {
        Ok(text) => text,
        Err(error) => {
            let reply = refusal(READ, error);
            format!("{} {}", reply.status, String::from_utf8(reply.body).unwrap())
        }
    }
}

const OUTSIDE_ROOTS: &str = r#"400 {"error":"Path outside readable roots"}"#;
const BLOCKED: &str = r#"400 {"error":"Access to credential/sensitive files is blocked"}"#;

#[test]
fn reads_only_below_the_roots() {
    let home = Home::new("roots");
    fs::create_dir_all(home.0.join("projects2")).unwrap();
    fs::write(home.0.join("projects2/x"), "x").unwrap();
    symlink(home.0.join("outside.txt"), home.0.join("projects/link")).unwrap();
    let policy = home.policy(&["projects"]);
    assert_eq!(outcome(read_text(&policy, "~/projects/app/../app/a.txt")), "hello");
    for path in ["~", "", "/", "/etc/passwd", "~/projects/../outside.txt", "~/projects2/x", "~/projects/link"] {
        assert_eq!(outcome(read_text(&policy, path)), OUTSIDE_ROOTS, "{path}");
        assert_eq!(outcome(usage(&policy, path)), OUTSIDE_ROOTS, "{path}");
    }
}

#[test]
fn credential_locations_stay_closed_through_links_and_dots() {
    let home = Home::new("credentials");
    let projects = home.0.join("projects");
    for name in [".env.local", ".npmrc", "id_rsa", "deploy.PEM", ".env.example"] {
        fs::write(projects.join(name), name).unwrap();
    }
    symlink(".env.local", projects.join("plain")).unwrap();
    symlink(home.0.join(".mso/auth-devices.json"), projects.join("devices")).unwrap();
    fs::create_dir_all(projects.join("real-kube")).unwrap();
    fs::write(projects.join("real-kube/config"), "x").unwrap();
    symlink(projects.join("real-kube"), home.0.join(".kube")).unwrap();
    let policy = home.policy(&[""]);
    for path in [
        "~/projects/.env.local", "~/projects/.npmrc", "~/projects/id_rsa", "~/projects/deploy.PEM", "~/projects/plain",
        "~/projects/devices", "~/projects/../.mso/auth-devices.json", "~/.kube/config", "~/projects/real-kube/config",
    ] {
        assert_eq!(outcome(read_text(&policy, path)), BLOCKED, "{path}");
        assert_eq!(outcome(usage(&policy, path)), BLOCKED, "{path}");
    }
    assert_eq!(outcome(read_text(&policy, "~/projects/.env.example")), ".env.example");
}

#[test]
fn an_opened_file_is_checked_again() {
    let home = Home::new("opened");
    let policy = home.policy(&["projects"]);
    let opened = |name: &str| {
        outcome(policy.check_open(&fs::File::open(home.0.join(name)).unwrap()).map(|()| "open".into()))
    };
    assert_eq!(opened("projects/app/a.txt"), "open");
    assert_eq!(opened("outside.txt"), OUTSIDE_ROOTS);
    assert_eq!(opened(".mso/auth-devices.json"), BLOCKED);
    let everything = FilePolicy::new(home.text(), "/", vec!["/".into()]);
    let virtual_file = fs::File::open("/proc/version").unwrap();
    assert!(matches!(everything.check_open(&virtual_file), Err(FileError::Refused("Virtual kernel filesystems are blocked"))));
}

#[test]
fn only_regular_files_up_to_the_limit() {
    let home = Home::new("kinds");
    let projects = home.0.join("projects");
    nix::unistd::mkfifo(&projects.join("pipe"), nix::sys::stat::Mode::S_IRUSR).unwrap();
    fs::File::create(projects.join("over")).unwrap().set_len(MAX_READ_BYTES + 1).unwrap();
    fs::write(projects.join("locked"), "x").unwrap();
    fs::set_permissions(projects.join("locked"), fs::Permissions::from_mode(0o000)).unwrap();
    symlink("loop", projects.join("loop")).unwrap();
    let policy = home.policy(&["projects"]);
    let read = |name: &str| outcome(read_text(&policy, &format!("~/projects/{name}")));
    assert_eq!(read("app"), r#"400 {"error":"Is a directory"}"#);
    assert_eq!(read("pipe"), r#"400 {"error":"Not a regular file"}"#);
    assert_eq!(read("over"), r#"400 {"error":"File too large to read (max 5 MiB)"}"#);
    assert_eq!(read("missing"), r#"404 {"error":"Not found"}"#);
    assert_eq!(read("app/a.txt/x"), r#"404 {"error":"Not found"}"#);
    assert_eq!(read("loop"), r#"500 {"error":"Operation failed"}"#);
    assert_eq!(read("a\0b"), r#"500 {"error":"Operation failed"}"#);
    assert_eq!(read(&"n/".repeat(2048)), r#"500 {"error":"Operation failed"}"#);
    // Root reads any file, so CI containers cannot show this one.
    if fs::File::open(projects.join("locked")).is_err() {
        assert_eq!(read("locked"), r#"403 {"error":"Permission denied"}"#);
    }
}

#[test]
fn settings_must_be_complete() {
    assert!(FilePolicy::parse("home=%2Fh&cwd=%2Fsrv&root=%2Fh%2Fprojects&root=x").is_some());
    for raw in ["", "home=%2Fh&cwd=%2Fsrv", "home=%2Fh&root=%2F", "home=h&cwd=%2F&root=%2F", "home=%2Fh&cwd=srv&root=%2F", "home=%2F%00&cwd=%2F&root=%2F"] {
        assert!(FilePolicy::parse(raw).is_none(), "{raw}");
    }
    let policy = FilePolicy::new("/h", "/srv", vec!["/".into(), "data".into()]);
    assert_eq!(policy.usage_default(), "data");
    assert_eq!(policy.absolute("../a/./b//c/.."), "/a/b");
}

#[test]
fn odd_requests_are_left_to_bun_without_asking_it() {
    let request = |method, target| ForwardRequest {
        method,
        target,
        host: None,
        cookie: None,
        authorization: None,
        content_type: None,
        accept: None,
        origin: None,
        sec_fetch_site: None,
        body: &[],
    };
    for (method, target) in [
        ("HEAD", "/api/v1/fs/read?path=a"),
        ("POST", "/api/v1/fs/usage"),
        ("GET", "/api/v1/fs/read/?path=a"),
        ("GET", "/api/v1/fs/write?path=a"),
        ("GET", "/api/v1/fs/read?path=a#b"),
        ("GET", "/api/v1/fs/read?path=\u{e9}"),
        ("GET", "/api/v1/fs/read?path=/%70roc/self/environ"),
    ] {
        assert!(respond(None, &request(method, target)).is_none(), "{method} {target}");
    }
    // No session cookie at all is the one answer that needs neither.
    assert_eq!(respond(None, &request("GET", "/api/v1/fs/read?path=a")).unwrap().status, 401);
}

#[test]
fn queries_and_strings_match_javascript() {
    assert_eq!(param("a=1&p%61th=%7E%2Fx+y%2Bz&path=2", "path").as_deref(), Some("~/x y+z"));
    assert_eq!(param("path=%zz%4%", "path").as_deref(), Some("%zz%4%"));
    assert_eq!(param("PATH=1", "path"), None);
    assert_eq!(json_string("\"\\\u{1}\u{8}\u{c}\n\u{7f}\u{2028}é"), "\"\\\"\\\\\\u0001\\b\\f\\n\u{7f}\u{2028}é\"");
}
