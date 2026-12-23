// Synthetic Playwright boundary: just enough of browser, context and page for the contract cases.
"use strict";

const { EventEmitter, once } = require("node:events"),
  { Readable } = require("node:stream"),
  { bytes, config, origin } = require("./contract-harness.cjs");
class Pg extends EventEmitter {
  constructor(c) {
    super();
    this.context = c;
    this.f = {
      page: () => this,
      url: () => this.uri
    };
    this.uri = "about:blank";
    this.controls = new Map();
    this.sensitive = false;
    this.visits = 0;
    this.attempts = 0;
    this.saves = 0;
    this.safe = "";
    this.pageReadFails = false;
  }
  async goto(url) {
    this.uri = url;
    this.visits++;
    this.controls.clear();
    for (const [key, spec] of Object.entries(config)) this.replace(key, spec);
    this.emit("framenavigated", this.f);
    this.safe = "Ready " + new URL(url).pathname;
    return {
      ok: () => true
    };
  }
  replace(k, spec = config[k]) {
    const id = spec.name,
      old = this.controls.get(id);
    if (old) old.isConnected = false;
    const el = {
      id: k === "query" ? "field" : k,
      role: spec.role,
      name: "",
      type: spec.action === "type" ? "text" : "button",
      value: "",
      placeholder: "",
      isConnected: true,
      autocomplete: "",
      getAttribute() {
        return null;
      },
      closest() {
        return k === "get" ? {
          href: origin + "/payload"
        } : null;
      },
      matches(q) {
        return q.includes("textarea") && this.type === "text";
      }
    };
    this.controls.set(id, el);
  }
  url() {
    return this.uri;
  }
  frames() {
    return [this.f];
  }
  mainFrame() {
    return this.f;
  }
  async title() {
    return "Offline QA";
  }
  locator(s) {
    const p = this;
    return {
      count: async () => Number(p.sensitive),
      evaluate: async fn => {
        if (p.pageReadFails) throw Error("fixture intentionally unavailable");
        return fn({
          innerText: "Private fixture text"
        });
      },
      innerText: async () => {
        if (p.pageReadFails) throw Error("fixture intentionally unavailable");
        return "private fixture text";
      },
      evaluateAll: async () => p.safe
    };
  }
  getByRole(role, {
    name
  }) {
    const p = this,
      found = () => {
        const n = p.controls.get(name);
        return n && n.role === role ? n : undefined;
      };
    return {
      count: async () => found() ? 1 : 0,
      isVisible: async () => !!found(),
      evaluate: async (fn, handle) => fn(found(), handle.node),
      elementHandle: async () => {
        const elem = found();
        return {
          node: elem,
          dispose: async () => {},
          evaluate: async fn => fn(elem),
          fill: async v => {
            elem.value = v;
          },
          click: async () => {
            p.attempts++;
            if (name === "Download") {
              if (p.failAfterDownload) p.pageReadFails = true;
              p.emit("download", {
                url: () => origin + "/payload",
                createReadStream: async () => Readable.from([bytes]),
                cancel: async () => {},
                delete: async () => {}
              });
              return;
            }
            if (name === "Delayed") {
              await once(p, "close");
              throw Error("fixture closes on abort");
            }
            p.saves++;
            p.safe = "Saved " + p.saves;
          }
        };
      }
    };
  }
  async waitForEvent(e) {
    const [v] = await once(this, e);
    return v;
  }
  async close() {
    if (!this.closed) {
      this.closed = true;
      this.emit("close");
    }
  }
}
class Ctx extends EventEmitter {
  constructor(opts) {
    super();
    this.opts = opts;
    this.pages = [];
    this.closed = false;
  }
  async routeWebSocket(p, fn) {
    this.sock = fn;
  }
  async route(p, fn) {
    this.handler = fn;
  }
  async newPage() {
    const pg = new Pg(this);
    this.pages.push(pg);
    return pg;
  }
  async close() {
    if (this.closed) return;
    this.closed = true;
    this.emit("close");
    await Promise.all(this.pages.map(p => p.close()));
  }
}
class Browser {
  constructor() {
    this.contexts = [];
  }
  async newContext(o) {
    const c = new Ctx(o);
    this.contexts.push(c);
    return c;
  }
}
module.exports = { Browser };
