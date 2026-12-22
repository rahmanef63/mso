import { afterEach, describe, expect, it, vi } from "vitest";
import { AcpClient } from "./acp-client";
import { AcpLineReader } from "./acp-framing";

const clients: AcpClient[] = [];
afterEach(() => { for (const client of clients.splice(0)) client.dispose(); });
const agent = (script: string, options = {}) => {
  const client = new AcpClient({ command: process.execPath, args: ["-e", script], ...options });
  clients.push(client);
  return client;
};
const ASK = (id: string) => `const w=m=>process.stdout.write(JSON.stringify(m)+"\\n");
let b="";process.stdin.on("data",c=>{b+=c;for(let i;(i=b.indexOf("\\n"))>=0;){const m=JSON.parse(b.slice(0,i));b=b.slice(i+1);
if(m.method)w({jsonrpc:"2.0",id:${id},method:"session/request_permission",params:{sessionId:"s",toolCall:{},options:[{optionId:"no",kind:"reject_once",name:"No"}]}}),globalThis.q=m.id;
else w({jsonrpc:"2.0",id:globalThis.q,result:{stopReason:m.id+":"+m.result.outcome.optionId}})}});`;

describe("ACP transport edges", () => {
  it("keeps a multi-byte character that two pipe chunks split", () => {
    const reader = new AcpLineReader(1024), lines: string[] = [];
    const bytes = Buffer.from('{"text":"harga €5 \u{1F680}"}\n');
    for (const byte of bytes) reader.push(Buffer.from([byte]), (line) => lines.push(line));
    expect(lines).toEqual(['{"text":"harga €5 \u{1F680}"}']);
  });

  it("answers a permission request that uses a string id", async () => {
    const client = agent(ASK('"req-1"'), { promptTimeoutMs: 5_000 });
    expect(await client.prompt("s", "x")).toBe("req-1:no");
  });

  it("does not leak an unhandled rejection when the run stops during a permission check", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      let decide!: (allow: boolean) => void, asked!: () => void;
      const waiting = new Promise<void>((resolve) => { asked = resolve; });
      const client = agent(ASK("7"), { permissionPolicy: () => { asked(); return new Promise<boolean>((resolve) => { decide = resolve; }); } });
      const prompt = expect(client.prompt("s", "x")).rejects.toThrow(/acp_aborted/);
      await waiting;
      client.abort(new Error("stopped"));
      await prompt;
      decide(false);
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(unhandled).not.toHaveBeenCalled();
    } finally { process.off("unhandledRejection", unhandled); }
  });
});
