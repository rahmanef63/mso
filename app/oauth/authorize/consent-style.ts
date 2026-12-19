// This stand-alone document loads before the Svelte shell. Match its semantic palette.
export const consentStyle = `
:root {
  color-scheme:light dark;
  --surface:#f2f2f7; --panel:#fff; --text:#1c1c1e; --muted:#52525b;
  --border:#c9c9d1; --accent:#185bc8; --warn:#92400e; --warn-bg:#fef3c7;
}
@media (prefers-color-scheme:dark) {
  :root {
    --surface:#1c1c1e; --panel:#2c2c2e; --text:#f2f2f5; --muted:#b4b4c0;
    --border:#56565e; --accent:#91c4ff; --warn:#fcd34d; --warn-bg:#483719;
  }
}
* { box-sizing:border-box }
body {
  margin:0; font: .875rem/1.45 system-ui,sans-serif; background:var(--surface); color:var(--text);
  display:grid; grid-template-columns:minmax(0,1fr); min-height:100dvh; place-items:center; padding:1rem;
}
.card {
  width:100%; max-width:34rem; min-width:0; overflow-wrap:anywhere;
  border:1px solid var(--border); border-radius:1rem; background:var(--panel);
  padding:clamp(1rem,4vw,1.5rem);
}
h1 { font-size:1.25rem; line-height:1.25; margin:0 0 .625rem }
h2, legend { font-size:.9375rem; font-weight:650; padding:0; margin:0 }
p { margin:.375rem 0; color:var(--muted) }
.badge { display:inline-block; font-size:.75rem; font-weight:600; color:var(--warn); background:var(--warn-bg); border-radius:.375rem; padding:.15rem .45rem }
.meta, small { font-size:.8125rem; color:var(--muted) }
.meta { margin:.375rem 0 }
code, .host { color:var(--text); font-family:ui-monospace,monospace; unicode-bidi:isolate }
.host { font-weight:600 }
.session { border-block:1px solid var(--border); margin:1rem 0; padding:1rem 0 }
.session label { display:grid; gap:.25rem; margin:.625rem 0; font-weight:600 }
input[type=text] { min-width:0; width:100%; background:var(--panel); color:var(--text); padding:.5rem; font:inherit; font-weight:400 }
fieldset { min-width:0; border:0; margin:0; padding:0 }
.tier { display:flex; gap:.625rem; align-items:baseline; padding:.5rem; cursor:pointer; border-radius:.5rem; min-height:44px }
.tier:has(:checked) { background:var(--surface) }
input[type=radio] { margin:0; flex:none; accent-color:var(--accent) }
.actions { display:flex; flex-wrap:wrap; gap:.5rem; margin-top:.75rem }
button,.btn,input[type=text] { min-height:44px; border-radius:.5rem; border:1px solid var(--border) }
button:not([hidden]),.btn {
  flex:1 1 auto; display:inline-flex; justify-content:center; align-items:center;
  padding:.5rem .75rem; font:inherit; font-weight:600; text-decoration:none;
  cursor:pointer; background:var(--accent); color:var(--panel)
}
input::placeholder { color:var(--muted); opacity:1 }
button.btn-secondary, .btn-secondary { background:var(--panel); color:var(--text) }
:is(button,.btn):hover { text-decoration:underline }
:focus-visible { outline:3px solid var(--accent); outline-offset:2px }
@media(max-width:28rem) {
  body { padding:.5rem }
  .session .actions { display:grid; grid-template-columns:minmax(0,1fr) }
}
`;
