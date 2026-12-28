// The synthetic home and the paths that rust-port-compare-files.mjs asks for. Every value is
// fake: a name such as id_rsa holds the text "fixture id_rsa".
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const CREDENTIALS = [".env", ".env.local", ".env.example", ".env/inside", ".envrc", ".mcp.json", ".mcp.json.bak", ".mcp.jsonx", ".npmrc", ".netrc.old", ".pypirc",
  "id_rsa", "id_rsa.pub", "id_ed25519", "id_ecdsa/inside", "server.pem", "SERVER.PEM", "server.pem/inside", "a.pem.txt", ".ENV", "ID_RSA", ".ssh/config", ".aws/config"];
const HOME_FILES = [".ssh/known_hosts", ".aws/config", ".bashrc", ".bashrc.d/x", ".config/gh/hosts.yml", ".config/other/x", ".docker/config.json", "vault/x", "vault2/x", ".claude/x", ".claude.json",
  ".git-credentials", "openbot-credentials/x", ".cloudflared/x", ".local/share/camoufox/x", ".local/share/other/x", "id_dsa", "notes.txt"];

const FOLDERS = `
import os, sys
root = sys.argv[1]
def folder(name, names, make=lambda path: open(path, "w").close()):
    os.makedirs(os.path.join(root, name), exist_ok=True)
    for item in names: make(os.path.join(root, name, item))
times = os.path.join(root, "vendor/times")
folder("vendor/times", map(str, range(40)))
for n, ns in enumerate([0, 1, 999, 1000, 500_000, 999_999, 1_000_000, 1_500_000, 999_999_999, 10**9, 1_700_000_000_123_456_789, 1_700_000_000_999_999_999, 1_766_900_000_000_000_001, -1_000, -500_000, -1_500_000_000, 4_000_000_000_333_333_333]):
    os.utime(os.path.join(times, str(n)), ns=(ns, ns))
for n in range(17, 40): os.utime(os.path.join(times, str(n)), ns=(0, 1_700_000_000_000_000_000 + n * 7_654_321_987_654_321 % 10**17))
os.makedirs(os.path.join(root, "vendor/many-times"))
for n in range(900):
    path = os.path.join(root, "vendor/many-times", str(n)); open(path, "w").close()
    ns = 1_798_462_986_000_000_000 + n * 1_953_125 if n % 2 else 1_500_000_000_000_000_000 + n * 333_333_333_777_777
    os.utime(path, ns=(ns, ns))
os.truncate(os.path.join(times, "0"), 7 * 10**9)
folder("vendor/exactly-1000", map(str, range(1000)))
folder("vendor/over-1000", map(str, range(1001)))
folder("vendor/over-10000", map(str, range(10050)))
folder("vendor/hidden-over-1000", list(map(str, range(995))) + [f"{n}.pem" for n in range(20)])
folder("vendor/long-names", [f"{n:03}" + "n" * 240 for n in range(900)])
folder("vendor/quoted-names", [f"{n:03}" + "\\x01" * 200 for n in range(250)])
folder("vendor/many-folders", [f"part{n}" for n in range(45)], os.mkdir)
folder("vendor/dots", ["a.", ".b", "c..d", "e.tar.gz", "..f", "g. h", "no", ".env.example"])
folder("find", ["Hit", "hit.d", "xHITx", ".hit", "STRASSE", "Straße", "ΟΔΟΣ", "İstanbul", "a.b", "a*b", "a b", "vault", ".ssh", ".config"], os.mkdir)
for path in ["1/2/3/4/5/hit6", "1/2/3/4/5/6/hit7", "node_modules/hit8", "dist/hit9", ".cache/hit10", ".turbo/hit11", ".open/hit12", "vault/hit13", ".ssh/hit14", "vendor-hit/hit15", "build/deep/hit16"]:
    os.makedirs(os.path.join(root, "find", path))
open(os.path.join(root, "find", "hit.txt"), "w").close()
os.symlink("Hit", os.path.join(root, "find", "hit-link"))
os.makedirs(os.path.join(root, "find", "locked-hit", "hit17")); os.chmod(os.path.join(root, "find", "locked-hit"), 0)
folder("alias/mso", ["inside"])
folder("alias-file", ["mso"])
folder("alias-link", ["os-vps"], os.mkdir); os.symlink("../alias/mso", os.path.join(root, "alias-link", "mso"))
folder("alias-out", ["my-osvps"], os.mkdir); os.symlink("../../outside", os.path.join(root, "alias-out", "mso"))
`;

/** Rust leaves these to Bun, because `/proc/self` means the process that reads it. */
export const inProc = (name) => name.split("/").includes("proc");

/** What to write and ask for below `home`, with Bun running in `root`. */
export function fileCases(home, root) {
  const at = (name) => path.join(home, name);
  function put(name, content = `fixture ${name}\n`) {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    writeFileSync(at(name), content);
  }
  function link(name, target) {
    mkdirSync(path.dirname(at(name)), { recursive: true });
    symlinkSync(target, at(name));
  }

  function writeTree() {
    put("projects/app/readme.txt", "hello\n");
    put("projects/app/empty.txt", "");
    put("projects/app/text.txt", `${String.fromCharCode(...Array(256).keys())}\u2028\u2029\ufeff héllo 🙂 </script> "quoted" \\`);
    put("projects/app/bom.txt", "\ufefftext");
    put("projects/app/bytes.bin", Buffer.from([0xff, 0xfe, 0x41, 0xc3, 0x28, 0xe2, 0x82, 0xf0, 0x9f, 0x98, 0x41, 0xed, 0xa0, 0x80, 0xf4, 0x90, 0x80, 0x80, 0xc0, 0xaf, 0xe2]));
    const noise = Buffer.alloc(200_000);
    for (let n = 0, seed = 7; n < noise.length; n += 1) { seed = (seed * 1103515245 + 12345) % 2147483648; noise[n] = seed >> 16; }
    put("projects/app/noise.bin", noise);
    put("projects/app/large.txt", "\\".repeat(2_000_000));
    put("projects/app/limit.txt", "a".repeat(5_000_000));
    put("projects/app/over.txt", "a".repeat(5_000_001));
    put("projects/app/locked.txt");
    chmodSync(at("projects/app/locked.txt"), 0);
    put("projects/app/locked/inside.txt");
    chmodSync(at("projects/app/locked"), 0);
    for (const name of ["a b+c%25&d=e#f?.txt", "héllo 🙂.txt", "new\nline.txt", "back\\slash.txt", "~", "...", "proc/x.txt", "process.txt"]) put(`projects/names/${name}`);
    for (const name of CREDENTIALS) put(`projects/${name.includes("/") ? "nested" : "flat"}/${name}`);
    for (const name of HOME_FILES) put(name);
    put("projects2/secret.txt");
    put("outside/file.txt");
    execFileSync("mkfifo", [at("projects/app/pipe")]);
    execFileSync("python3", ["-I", "-c", "import os,sys; d=os.fsencode(sys.argv[1]); open(d+b'/raw-\\xff.txt','w').write('x'); os.symlink(b'raw-\\xff.txt', d+b'/to-raw')", at("projects/names")]);
    link("projects/links/inside", "../app/readme.txt");
    link("projects/links/dir", "../app");
    link("projects/links/broken", "nowhere");
    link("projects/links/loop", "loop");
    link("projects/links/outside", at("outside/file.txt"));
    link("projects/links/outside-dir", at("outside"));
    link("projects/links/system", "/etc/passwd");
    link("projects/links/plain-name", "../flat/.env.local");
    link("projects/links/key", "../flat/id_rsa");
    link("projects/links/devices", at(".mso/auth-devices.json"));
    link("projects/links/.env", "../app/readme.txt");
    // A protected directory that is a link: its target is protected as well.
    put("projects/kube-real/config");
    link(".kube", at("projects/kube-real"));
    link("root-link", at("projects"));
    writeFolders();
  }

  /** Folders whose listing or search is hard to get right: order, times, sizes and budgets. The
   * large ones are below `vendor`, which a search of ~/projects does not enter. */
  function writeFolders() {
    execFileSync("python3", ["-I", "-c", FOLDERS, at("projects")]);
    const random = (() => { let seed = 11; return (below) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % below; }; })();
    const letters = [..."aAbBzZ09 _-.,;!?'\"()[]{}@*&#%`^+<=>|~$éÉèêëñÑçßæÆøØåÅäöÿœłđðþıİşğžčšřαΑβωΩςσабвяЯёЁїאבاب中文字日本ひらがなカタカナハﾊ한글각ไทยกขहि१२٣٤①②½ﬁﬂ＠Ａａ—–‐€£¥©™🙂🚀👩🏽‍💻\u0301\u0308\u0323\u200d\u00a0\u3000\u0001\u007f"];
    for (let folder = 0; folder < 8; folder += 1) {
      const names = new Set(folder === 0 ? letters.filter((name) => name !== ".") : []);
      while (names.size < 700) names.add(Array.from({ length: 1 + random(7) }, () => letters[random(folder % 2 ? 24 : letters.length)]).join(""));
      for (const name of names) if (name !== "." && name !== "..") put(`projects/vendor/order/${folder}/${name}`, "");
    }
  }

  /** Paths as a client writes them. */
  function paths() {
    const cases = {
      "a file": "~/projects/app/readme.txt", "an absolute path": at("projects/app/readme.txt"), "relative to Bun": "package.json", "relative, missing": "readme.txt",
      "empty path": "", "home": "~", "filesystem root": "/", "dot": ".", "parent": "..", "a user name": "~root/x", "tilde and two slashes": "~//projects/app/readme.txt",
      "inside after ..": "~/projects/app/../app/./readme.txt", "out with ..": "~/projects/../notes.txt", "to MSO's store with ..": "~/projects/../.mso/auth-devices.json",
      "far out with ..": `~/projects/${"../".repeat(40)}etc/passwd`, "MSO's store": "~/.mso/auth-devices.json", "app secret": ".env.local", "app secret, absolute": path.join(root, ".env.local"),
      "app example": ".env.example", "root name as a prefix": "~/projects2/secret.txt", "system file": "/etc/passwd", "shadow": "/etc/shadow", "a device": "/dev/zero",
      "trailing slash": "~/projects/app/readme.txt/", "below a file": "~/projects/app/readme.txt/x", "missing": "~/projects/app/nothing", "missing directory": "~/projects/nothing/x",
      "NUL": "~/projects/app/readme.txt\0", "NUL outside": "/etc/passwd\0", "long name": `~/projects/${"n".repeat(300)}`, "leading space": " ~/projects/app/readme.txt",
      "the roots": "~/projects", "a root with a slash": "~/projects/", "other home file": "~/notes.txt", "a linked root": "~/root-link/app/readme.txt", "linked store target": "~/projects/kube-real/config", "linked store": "~/.kube/config",
    };
    for (const name of ["empty.txt", "text.txt", "bom.txt", "bytes.bin", "noise.bin", "large.txt", "limit.txt", "over.txt", "locked.txt", "locked", "locked/inside.txt", "pipe", "socket", ""]) cases[`app/${name}`] = `~/projects/app/${name}`;
    for (const name of ["a b+c%25&d=e#f?.txt", "héllo 🙂.txt", "new\nline.txt", "back\\slash.txt", "~", "...", "proc/x.txt", "process.txt", "raw-\ufffd.txt", "to-raw"]) cases[`names/${JSON.stringify(name)}`] = `~/projects/names/${name}`;
    for (const name of ["inside", "dir", "dir/readme.txt", "broken", "loop", "loop/x", "outside", "outside-dir/file.txt", "outside-dir/../app/readme.txt", "system", "plain-name", "key", "devices", ".env"]) cases[`links/${name}`] = `~/projects/links/${name}`;
    for (const name of CREDENTIALS) cases[`credential ${name}`] = `~/projects/${name.includes("/") ? "nested" : "flat"}/${name}`;
    for (const name of HOME_FILES) cases[`home ${name}`] = `~/${name}`;
    for (const name of [".ssh", ".aws", ".config", ".config/gh", ".docker", "vault", ".claude", ".mso", ".mso/../.ssh", "projects/flat", "projects/nested/.ssh", ".kube", "projects/kube-real"]) cases[`folder ${name}`] = `~/${name}`;
    return cases;
  }

  /** Queries that a URL parser may read differently. */
  const QUERIES = {
    "no query": "", "question mark only": "?", "other parameter": "?q=x", "path without =": "?path", "the first path counts": "?path=~/projects/app/readme.txt&path=/etc/passwd",
    "encoded name": "?p%61th=~/projects/app/readme.txt", "encoded name and a plain one": "?%70ath=/etc/passwd&path=~/projects/app/readme.txt", "upper case name": "?PATH=/etc/passwd",
    "plus": "?path=~/projects/names/a+b%2Bc%2525%26d%3De%23f%3F.txt", "plus unencoded": "?path=~/projects/names/a+b+c", "encoded dots": "?path=~%2Fprojects%2F%2e%2e%2F.mso%2Fauth-devices.json",
    "lone percent": "?path=~/projects/app/%", "half escape": "?path=~/projects/app/%4", "bad escape": "?path=~/projects/app/%zz", "bad UTF-8": "?path=~/projects/names/raw-%ff.txt", "surrogate": "?path=~/%ed%a0%80",
    "byte order mark": "?path=%ef%bb%bf~/projects/app/readme.txt", "double encoding": "?path=~/projects/%252e%252e/.mso/auth-devices.json", "semicolon": "?a=1;path=~/projects/app/readme.txt", "empty pairs": "?&&path=~/projects/app/readme.txt&",
    "fragment": "?path=~/projects/app/readme.txt#x", "raw quotes": "?path=~/projects/'\"<>`{}|^", "equals in value": "?path=~/projects/a=b=c", ...Object.fromEntries([4094, 4095, 4096, 4097, 5000].map((length) => [`a path of ${length} bytes`, `?path=${at("projects").padEnd(length, "/n")}`])),
    "longer than the host takes": `?path=~/projects/${"n/".repeat(9000)}`, "slashes in query": "?path=~/projects/app/readme.txt?x",
  };

  /** Folders to list, below ~/projects. */
  const FOLDER_NAMES = [...Array.from({ length: 8 }, (_, n) => `vendor/order/${n}`), "names", "links", "flat", "nested", ...["times", "many-times", "exactly-1000", "over-1000", "over-10000", "hidden-over-1000", "long-names", "quoted-names", "dots", "order", "order/"].map((name) => `vendor/${name}`),
    "find", "find/vault", "find/.ssh", "find/hit-link", "find/hit.txt", "find/locked-hit", "find/../vendor/dots", "links/dir", "links/outside-dir", "links/broken", "alias-out/mso"];

  /** `q` and `root` of searches. */
  const SEARCHES = [
    ...["hit", " HIT ", "\ufeffhit\u3000", "\u0085", "\u0085hit", "", " ", "\t\n", "İ", "i̇", "ß", "SS", "οδοσ", "ΟΔΟΣ", "ς", ".", "a.b", "a*b", ".*", "a b", "\0", "\ud800", "nothing like it", "x".repeat(3000)].map((q) => [q, "~/projects/find"]),
    ["part", "~/projects/vendor/many-folders"], ["part4", "~/projects/vendor/many-folders"], ["none", "~/projects/vendor/over-10000"], ["part", "~/projects/vendor"], ["app", undefined], ["hit", undefined], ["none", undefined],
    ...["os-vps", "OS VPS", "os_vps!", "Manef Shell OS", "manef-shell-os", "msovps", "mso vps", "mso", "osvpş", "OSVPS\u212a"].flatMap((q) => ["alias", "alias-file", "alias-link", "alias-out"].map((root) => [q, `~/projects/${root}`])), ["os-vps", undefined],
    ["file", "~/outside"], ["x", ""], ["x", "~"], ["known", "~/.ssh"], ["x", "~/projects/app/readme.txt"], ["x", "~/projects/nowhere"], ["hit", "projects/find"],
  ];
  const QUERY_STRINGS = ["", "?", "?root=~/projects/find", "?q", "?q=", "?q=hit&q=x&root=~/projects/find", "?q=h%69t&root=~/projects/find", "?q=a+b&root=~/projects/find", "?q=a%2Bb&root=~/projects/find", "?q=%ff&root=~/projects/find", "?q=%zz&root=~/projects/find",
    "?Q=hit&root=~/projects/find", "?q=hit&path=~/projects/find", "?q=hit&root=~/projects/find&max=1&maxDepth=0"];

  return { at, writeTree, paths, QUERIES, FOLDER_NAMES, SEARCHES, QUERY_STRINGS };
}
