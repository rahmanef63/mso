// The synthetic home and the paths that rust-port-compare-files.mjs asks for. Every value is
// fake: a name such as id_rsa holds the text "fixture id_rsa".
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

const CREDENTIALS = [".env", ".env.local", ".env.example", ".env/inside", ".envrc", ".mcp.json", ".mcp.json.bak", ".mcp.jsonx", ".npmrc", ".netrc.old", ".pypirc",
  "id_rsa", "id_rsa.pub", "id_ed25519", "id_ecdsa/inside", "server.pem", "SERVER.PEM", "server.pem/inside", "a.pem.txt", ".ENV", "ID_RSA", ".ssh/config", ".aws/config"];
const HOME_FILES = [".ssh/known_hosts", ".aws/config", ".bashrc", ".bashrc.d/x", ".config/gh/hosts.yml", ".config/other/x", ".docker/config.json", "vault/x", "vault2/x", ".claude/x", ".claude.json",
  ".git-credentials", "openbot-credentials/x", ".cloudflared/x", ".local/share/camoufox/x", ".local/share/other/x", "id_dsa", "notes.txt"];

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

  return { at, writeTree, paths, QUERIES };
}
