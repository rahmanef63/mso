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

/// The owner's setting opens the owner's files, not those of MSO.
#[test]
fn sensitive_files_open_only_with_the_setting() {
    let _turn = alone();
    let home = Home::new("sensitive");
    for name in [".ssh/config", ".ssh/id_ed25519", ".bashrc", ".config/gh/hosts.yml", "vault/x", "projects/id_rsa"] {
        fs::create_dir_all(home.0.join(name).parent().unwrap()).unwrap();
        fs::write(home.0.join(name), "made up").unwrap();
    }
    for name in [".ssh/x.pem", ".ssh/.env", "projects/.env.local", "projects/.npmrc", ".npmrc", ".netrc", "projects/a.pem"] {
        fs::write(home.0.join(name), "made up").unwrap();
    }
    symlink(home.0.join(".mso"), home.0.join("projects/store")).unwrap();
    let closed = home.policy(&[""]);
    let open = closed.clone().with_sensitive_files();
    for path in ["~/.ssh/config", "~/.ssh/id_ed25519", "~/.bashrc", "~/.config/gh/hosts.yml", "~/vault/x", "~/projects/id_rsa"] {
        assert_eq!(outcome(read_text(&closed, path)), BLOCKED, "{path}");
        assert_eq!(outcome(read_text(&open, path)), "made up", "{path}");
    }
    for path in [
        "~/.ssh/x.pem", "~/.ssh/.env", "~/projects/.env.local", "~/projects/.npmrc", "~/.npmrc", "~/.netrc", "~/projects/a.pem",
        "~/.mso/auth-devices.json", "~/projects/store/auth-devices.json",
    ] {
        assert_eq!(outcome(read_text(&closed, path)), BLOCKED, "{path}");
        assert_eq!(outcome(read_text(&open, path)), BLOCKED, "{path}");
    }
    assert_eq!(listed(&closed, "~/.ssh"), BLOCKED);
    assert_eq!(names(&listed(&open, "~/.ssh")), ["config:file", "id_ed25519:file"]);
    assert!(!names(&listed(&open, "~")).iter().any(|name| name.starts_with(".mso") || name.starts_with(".n")));
    // The setting comes from Bun alone. A strict home wins.
    for (names, expected) in [(&["home"][..], BLOCKED), (&["home-with-sensitive"], "made up"), (&["home-with-sensitive", "home"], BLOCKED)] {
        let raw: String = names.iter().map(|name| format!("{name}={}&", home.text())).collect();
        let policy = FilePolicy::parse(&format!("{raw}cwd=%2F&root={}", home.text())).unwrap();
        assert_eq!(outcome(read_text(&policy, "~/.ssh/config")), expected, "{names:?}");
    }
}

#[test]
fn an_opened_file_is_checked_again() {
    let home = Home::new("opened");
    let policy = home.policy(&["projects"]);
    let opened = |name: &str| {
        outcome(policy.check_open(&fs::File::open(home.0.join(name)).unwrap()).map(|_| "open".into()))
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
    let files = FileReads::new(None);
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
        ("GET", "/api/v1/fs/search?q=x&root=/%70roc/self/cwd"),
    ] {
        assert!(matches!(files.respond(&request(method, target), None), FileAnswer::Bun(None)), "{method} {target}");
    }
    // No session cookie at all is the one answer that needs neither.
    for route in ROUTES {
        let FileAnswer::Reply(reply) = files.respond(&request("GET", route), None) else { panic!("{route}") };
        assert_eq!(reply.status, 401, "{route}");
    }
}

#[test]
fn queries_and_strings_match_javascript() {
    assert_eq!(param("a=1&p%61th=%7E%2Fx+y%2Bz&path=2", "path").as_deref(), Some("~/x y+z"));
    assert_eq!(param("path=%zz%4%", "path").as_deref(), Some("%zz%4%"));
    assert_eq!(param("PATH=1", "path"), None);
    assert_eq!(json_string("\"\\\u{1}\u{8}\u{c}\n\u{7f}\u{2028}é"), "\"\\\"\\\\\\u0001\\b\\f\\n\u{7f}\u{2028}é\"");
}

/// Only two scans run at a time in one process, so these tests take turns.
fn alone() -> std::sync::MutexGuard<'static, ()> {
    static TURN: std::sync::Mutex<()> = std::sync::Mutex::new(());
    TURN.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
}

fn listed(policy: &FilePolicy, path: &str) -> String {
    outcome(enumerate::list(policy.clone(), path.into()))
}

fn found(policy: &FilePolicy, query: &str, root: Option<&str>) -> String {
    outcome(enumerate::search(policy.clone(), query.into(), root.map(Into::into)))
}

/// `name:kind` of each entry, in order.
fn names(listing: &str) -> Vec<String> {
    let listing: serde_json::Value = serde_json::from_str(listing).expect(listing);
    let field = |entry: &serde_json::Value, key: &str| entry[key].as_str().unwrap().to_owned();
    listing["entries"].as_array().unwrap().iter().map(|e| field(e, "name") + ":" + &field(e, "kind")).collect()
}

#[test]
fn a_listing_hides_credentials_and_what_lies_outside() {
    let _turn = alone();
    let home = Home::new("list");
    let projects = home.0.join("projects");
    for name in ["b.txt", "B.txt", "_a", "a10", "a2", "é", "f", ".env.local", "id_rsa"] {
        fs::write(projects.join(name), "x").unwrap();
    }
    symlink("a2", projects.join("to-file")).unwrap();
    symlink("app", projects.join("to-app")).unwrap();
    symlink(home.0.join("outside.txt"), projects.join("to-outside")).unwrap();
    symlink("nowhere", projects.join("to-nothing")).unwrap();
    let policy = home.policy(&["projects"]);
    let listing = listed(&policy, "~/projects");
    assert_eq!(
        names(&listing),
        ["app:dir", "to-app:dir", "to-nothing:dir", "to-outside:dir", "_a:file", "a10:file", "a2:file", "b.txt:file", "B.txt:file", "é:file", "f:file", "to-file:file"]
    );
    let end = format!(r#""roots":[{{"label":"Projects","path":"{0}/projects"}}],"parent":null}}"#, home.text());
    assert!(listing.ends_with(&end), "{listing}");
    // Without home among the roots, home means the first root.
    assert_eq!(listed(&policy, "~"), listing);
    assert_eq!(listed(&policy, "~/projects/app/a.txt"), r#"404 {"error":"Not found"}"#);
    assert_eq!(listed(&policy, "~/projects/to-outside"), OUTSIDE_ROOTS);
    assert_eq!(listed(&home.policy(&[""]), "~/.mso"), listed(&home.policy(&[""]), "~/.mso"));
    assert!(!listed(&home.policy(&[""]), "~/.mso").contains("auth-devices"));
}

#[test]
fn scans_have_a_budget() {
    let _turn = alone();
    let home = Home::new("budget");
    let many = home.0.join("projects/many");
    fs::create_dir(&many).unwrap();
    for n in 0..1000 {
        fs::write(many.join(n.to_string()), "").unwrap();
    }
    let policy = home.policy(&["projects"]);
    assert_eq!(names(&listed(&policy, "~/projects/many")).len(), 1000);
    fs::write(many.join("one more"), "").unwrap();
    assert_eq!(listed(&policy, "~/projects/many"), r#"413 {"error":"Directory exceeds 1000 entries; choose a narrower directory"}"#);
    let long = home.0.join("projects/long");
    fs::create_dir(&long).unwrap();
    for n in 0..900 {
        fs::write(long.join(format!("{n}{}", "n".repeat(240))), "").unwrap();
    }
    let over = r#"413 {"error":"Filesystem enumeration budget exceeded; choose a narrower directory"}"#;
    assert_eq!(listed(&policy, "~/projects/long"), over);
    for n in 0..10_000 {
        fs::write(many.join(format!("{n}.txt")), "").unwrap();
    }
    assert_eq!(found(&policy, "nothing has this name", None), over);
}

#[test]
fn times_print_as_in_javascript() {
    for (seconds, nanoseconds, expected) in [
        (0, 0, "0"),
        (0, 1, "0.000001"),
        (-2, 500_000_000, "-1500"),
        (1_700_000_000, 123_456_789, "1700000000123.4568"),
        (1_700_000_000, 999_999_999, "1700000001000"),
        (1_798_462_986, 211_781_250, "1798462986211.7812"),
        (1_798_462_986, 260_781_500, "1798462986260.7815"),
    ] {
        assert_eq!(enumerate::milliseconds(seconds, nanoseconds), expected);
    }
}

#[test]
fn two_scans_at_a_time() {
    let _turn = alone();
    let home = Home::new("busy");
    let policy = home.policy(&["projects"]);
    let held = [(); 2].map(|()| enumerate::Scan::start().unwrap());
    let busy = r#"429 {"error":"Filesystem enumeration busy"}"#;
    assert_eq!(listed(&policy, "~/projects"), busy);
    assert_eq!(found(&policy, "app", None), busy);
    assert_eq!(found(&policy, " ", None), "[]");
    drop(held);
    assert_eq!(names(&listed(&policy, "~/projects")), ["app:dir"]);
}

#[test]
fn a_search_finds_folders_and_known_names() {
    let _turn = alone();
    let home = Home::new("search");
    let projects = home.0.join("projects");
    for name in ["mso", "Deep/1/2/3/4/5/hit6", "Deep/1/2/3/4/5/6/hit7", "node_modules/hit", ".hidden/hit", ".hit", "vault/hit", ".ssh/hit"] {
        fs::create_dir_all(projects.join(name)).unwrap();
    }
    fs::write(projects.join("hit.txt"), "x").unwrap();
    symlink("mso", projects.join("hit-link")).unwrap();
    let policy = home.policy(&["projects"]);
    let paths = |query: &str| {
        let hits: Vec<serde_json::Value> = serde_json::from_str(&found(&policy, query, None)).unwrap();
        let mut paths: Vec<_> =
            hits.iter().map(|hit| hit["path"].as_str().unwrap()[home.text().len()..].to_owned()).collect();
        paths.sort();
        paths
    };
    assert_eq!(paths(" HIT\u{feff}"), ["/projects/.hit", "/projects/Deep/1/2/3/4/5/hit6", "/projects/vault/hit"]);
    for query in ["os-vps", "Manef Shell OS", "MSO VPS"] {
        assert_eq!(paths(query), ["/projects/mso"], "{query}");
    }
    assert_eq!(paths("\u{85}"), [""; 0]);
    assert_eq!(found(&policy, "x", Some("~")), OUTSIDE_ROOTS);
    assert_eq!(found(&policy, "x", Some("~/projects/none")), r#"404 {"error":"Not found"}"#);
}

const REPOSITORY: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../..");

#[test]
fn tables_are_those_of_bun() {
    let source = |name: &str| fs::read_to_string(format!("{REPOSITORY}/lib/host/{name}")).unwrap();
    let aliases = source("project-aliases.ts");
    let aliases: Vec<Vec<&str>> =
        aliases.lines().filter(|line| line.contains("alias: \"")).map(|line| line.split('"').collect()).collect();
    assert_eq!(aliases.iter().map(|row| (row[1], row[3])).collect::<Vec<_>>(), enumerate::ALIASES);

    let limits = source("fs-enumeration.ts");
    for text in [
        "Filesystem enumeration busy\", 429", "Filesystem enumeration deadline exceeded\", 408",
        "Filesystem enumeration budget exceeded; choose a narrower directory\", 413", "Filesystem response budget exceeded\", 413",
        "MAX_ENTRIES = 10_000, MAX_BYTES = 256 * 1024, TIME_MS = 5_000", "active >= 2",
    ] {
        assert!(limits.contains(text), "{text}");
    }
    let skipped = limits.split_once("SEARCH_SKIP = new Set([").unwrap().1.split_once(']').unwrap().0;
    assert!(skipped.split(", ").map(|name| name.trim_matches('"')).eq(enumerate::SKIPPED));

    let kinds = source("fs.ts");
    let kinds = kinds.split_once("const MIME").unwrap().1.split_once("};").unwrap().0;
    let mut checked = 0;
    for pair in kinds.lines().filter(|line| !line.trim_start().starts_with("//")).flat_map(|line| line.split(',')) {
        let Some((extension, kind)) = pair.trim().split_once(": \"") else { continue };
        let extension = extension.trim_matches('"');
        assert_eq!(raw::mime_for(&format!("/a.b/c.{}", extension.to_uppercase())), kind.trim_end_matches('"'), "{extension}");
        checked += 1;
    }
    assert_eq!(checked, 39);
    for name in ["/a.png/readme", "/x.html", "/x.xml", "/x.js", "/x.css", "/x.txt", "/x.svgz"] {
        assert_eq!(raw::mime_for(name), "application/octet-stream", "{name}");
    }
}

#[test]
fn ranges_as_bun_reads_them() {
    const CAP: u64 = 32 * 1024 * 1024;
    for (range, size, expected) in [
        ("bytes=0-0", 10, Some((0, 0))),
        ("bytes=2-", 10, Some((2, 9))),
        ("bytes=-3", 10, Some((7, 9))),
        ("bytes=-30", 10, Some((0, 9))),
        ("bytes=5-99999999999999999999999", 10, Some((5, 9))),
        ("bytes=0-", CAP * 2, Some((0, CAP - 1))),
        ("bytes=9-9", 10, Some((9, 9))),
        ("bytes=10-", 10, None),
        ("bytes=99999999999999999999999-", 10, None),
        ("bytes=-0", 10, None),
        ("bytes=5-4", 10, None),
        ("bytes=0-", 0, None),
        ("bytes=-", 10, None),
        ("bytes=0-1,3-4", 10, None),
        ("bytes=+1-2", 10, None),
        ("bytes= 1-2", 10, None),
        ("Bytes=1-2", 10, None),
        ("items=1-2", 10, None),
    ] {
        assert_eq!(raw::parse_range(range, size), expected, "{range} of {size}");
    }
}

#[test]
fn raw_files_keep_their_type_and_take_a_slot() {
    let home = Home::new("raw");
    fs::write(home.0.join("projects/a.svg"), "0123456789").unwrap();
    fs::File::create(home.0.join("projects/big.mp4")).unwrap().set_len(33 * 1024 * 1024).unwrap();
    let files = FileReads::new(None);
    let policy = home.policy(&["projects"]);
    let ask = |query: &str, path: &str, range| files.raw(&policy, "reader=one", query, path, range);
    let reply = |answer| match answer {
        FileAnswer::Reply(reply) => reply,
        FileAnswer::Stream(file) => file.into_reply().unwrap(),
        FileAnswer::Bun(_) => panic!("left to Bun"),
    };
    let header = |reply: &ProxyResponse, name: &str| {
        reply.extra_headers.iter().find(|(key, _)| key == name).map(|(_, value)| value.clone())
    };
    let part = reply(ask("", "~/projects/a.svg", Some(" bytes=2-4 ")));
    assert_eq!((part.status, part.body.as_slice()), (206, &b"234"[..]));
    assert_eq!(part.content_type, "image/svg+xml");
    assert_eq!(header(&part, "Content-Range").as_deref(), Some("bytes 2-4/10"));
    assert_eq!(header(&part, "Content-Security-Policy").as_deref(), Some("sandbox"));
    let refused = reply(ask("", "~/projects/a.svg", Some("bytes=10-")));
    assert_eq!((refused.status, header(&refused, "Content-Range").as_deref()), (416, Some("bytes */10")));
    assert_eq!(reply(ask("", "~/projects/big.mp4", None)).status, 413);
    assert_eq!(reply(ask("", "~/projects/big.mp4", Some("bytes=-1"))).body, [0]);
    assert_eq!(reply(ask("", "", None)).status, 400);
    assert_eq!(reply(ask("", "~/outside.txt", None)).status, 400);
    assert_eq!(reply(ask("", "~/projects/a\0b", None)).status, 404);

    let held: Vec<_> = (0..4).map(|_| ask("thumb=1", "~/projects/a.svg", None)).collect();
    assert!(held.iter().all(|answer| matches!(answer, FileAnswer::Bun(Some(_)))));
    let busy = reply(ask("", "~/projects/a.svg", None));
    assert_eq!((busy.status, busy.body.as_slice()), (429, &br#"{"error":"file_streams_busy"}"#[..]));
    let others: Vec<_> = (0..12).map(|n| files.streams.admit(&format!("other{}", n / 4)).unwrap()).collect();
    assert!(files.streams.admit("last").is_none());
    drop((held, others));
    assert_eq!(reply(ask("thumb=1", "~/projects/a.svg", Some("bytes=0-0"))).body, b"0");
    assert!(files.streams.admit("last").is_some());
}

#[test]
fn a_file_is_sent_whole_with_its_length() {
    use std::io::Read as _;
    let home = Home::new("send");
    fs::write(home.0.join("projects/big.bin"), vec![7; 5_000_000]).unwrap();
    let files = FileReads::new(None);
    let answer = files.raw(&home.policy(&["projects"]), "reader=one", "", "~/projects/big.bin", None);
    let FileAnswer::Stream(file) = answer else { panic!("no stream") };
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let address = listener.local_addr().unwrap();
    let server = std::thread::spawn(move || file.send(&mut listener.accept().unwrap().0).unwrap());
    let mut bytes = Vec::new();
    std::net::TcpStream::connect(address).unwrap().read_to_end(&mut bytes).unwrap();
    server.join().unwrap();
    let head = bytes.len() - 5_000_000;
    let text = String::from_utf8(bytes[..head].to_vec()).unwrap().to_lowercase();
    assert!(text.starts_with("http/1.1 200") && text.contains("content-length: 5000000\r\n"), "{text}");
    assert!(bytes[head..].iter().all(|byte| *byte == 7));
}
