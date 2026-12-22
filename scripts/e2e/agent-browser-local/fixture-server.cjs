// Two process-owned loopback servers: the fixture site, and a second origin that must never be reached.
"use strict";

const http = require("node:http");
const bytes = Buffer.from("MSO browser QA fixture v1\n");
const listen = s => new Promise((yes, no) => {
  s.once("error", no);
  s.listen(0, "127.0.0.1", yes);
});
const close = s => new Promise(r => s.close(r));

async function startFixture() {
  const hits = { clicks: { A: 0, B: 0 }, downloads: { A: 0, B: 0 }, cookieSent: false, unexpected: 0 };
  const alt = http.createServer((q, r) => {
    hits.unexpected++;
    r.end("second fixture origin");
  });
  await listen(alt);
  const other = "http://127.0.0.1:" + alt.address().port;
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, "http://unused.invalid");
    r.setHeader("Cache-Control", "no-store");
    // A fixed choice, so a request can never name an arbitrary counter.
    const who = u.searchParams.get("who") === "B" ? "B" : "A";
    if (u.pathname === "/count") {
      hits.clicks[who]++;
      return r.end("OK");
    }
    if (u.pathname === "/payload") {
      hits.downloads[who]++;
      r.setHeader("Content-Type", "application/octet-stream");
      r.setHeader("Content-Disposition", 'attachment; filename="fixture.bin"');
      return r.end(bytes);
    }
    if (u.pathname === "/marker") {
      r.setHeader("Set-Cookie", "mso_test_marker=synthetic_session; SameSite=Strict; HttpOnly; Path=/");
    }
    if (u.pathname === "/other") {
      r.writeHead(302, {
        location: other + "/only-for-neg-test"
      });
      return r.end();
    }
    if (q.headers.cookie) hits.cookieSent = true;
    if (u.pathname !== "/" && u.pathname !== "/marker" && u.pathname !== "/view-cookie") {
      r.statusCode = 404;
      return r.end();
    }
    const marker = false; /* initialized in DOM; remote calls are anonymous */
    r.setHeader("Content-Type", "text/html; charset=utf-8");
    r.end(`<!doctype html><title>Fixture ${who}</title><main><h1>MSO QA ${who}</h1>
 <p>fixturePrivateCopyOutsideObservedArea</p><p data-mso-agent-observe role=status id=out>Ready ${who} ${marker ? "SYNTHETIC_PRESENT" : "SYNTHETIC_ABSENT"}</p>
 <label for=field>Query</label><input id=field type=text>
 <button id=next type=button>Next</button><button id=slow type=button disabled>Delayed</button>
 <a download="fixture.bin" href="/payload?who=${who}">Download</a>
 <script>let value=0;async function record(){await fetch("/count?who=${who}");document.querySelector('#out').textContent="Saved ${who} "+(++value);}
  document.querySelector('#next').onclick=record;document.querySelector('#slow').onclick=record;
  if(location.pathname==="/marker")document.cookie="mso_test_marker=synthetic_session; SameSite=Strict; Path=/";
  document.querySelector("#out").textContent="Ready ${who} "+(document.cookie.includes("mso_test_marker=synthetic_session")?"SYNTHETIC_PRESENT":"SYNTHETIC_ABSENT");
  window.addEventListener('keydown',e=>{if(e.key==='F9')document.querySelector('#slow').disabled=false;});
 </script></main>`);
  });
  await listen(srv);
  const origin = "http://127.0.0.1:" + srv.address().port;
  return { origin, other, hits, close: () => Promise.all([close(alt), close(srv)]) };
}
module.exports = { bytes, startFixture };
