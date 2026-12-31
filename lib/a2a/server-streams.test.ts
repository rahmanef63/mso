import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
const root = mkdtempSync(path.join(os.tmpdir(), "mso-a2a-streams-"));
process.env.OS_A2A_CREDENTIAL_STORE = path.join(root, "outbound.json");
process.env.OS_A2A_INBOUND_TOKEN_STORE = path.join(root, "inbound.json");
process.env.OS_A2A_TASK_STORE = path.join(root, "tasks.json");
process.env.OS_A2A_INBOUND_ENABLED = "1";
process.env.OS_PUBLIC_ORIGIN = "https://mso.example.test";
process.env.NEXT_PUBLIC_OS_DEMO = "0";
const runner = vi.hoisted(() => vi.fn());
vi.mock("./inbound-agent", () => ({ runInboundA2AAgent: runner }));
const { createA2AInboundToken, removeA2AInboundToken } = await import("./credentials");
const { createA2ATask } = await import("./tasks");
const { handleA2ARequest } = await import("./server");
const { a2aSseResponse } = await import("./server-stream");
const { publishA2AEvent, registerA2AStream } = await import("./server-events");
const capabilities = { list: () => [], invoke: vi.fn(async () => ({ content: [] })) };
const handle = (req: Request) => handleA2ARequest(req, capabilities);
afterAll(() => rmSync(root, { recursive: true, force: true }));
afterEach(() => vi.unstubAllEnvs());

const rpc = (token: string | null, body: object) =>
  new Request("https://mso.example.test/a2a/v1", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  });

describe("authenticated inbound A2A server", () => {
  it("closes standalone task subscriptions on terminal events and credential revocation", async () => {
    const {token,profile} = await createA2AInboundToken("subscription-lifecycle","read");
    const task = await createA2ATask(`a2a:${profile.id}`,"read",{messageId:"lifecycle",role:"ROLE_USER",parts:[{text:"inspect",mediaType:"text/plain"}]});
    const response = await handle(rpc(token,{jsonrpc:"2.0",id:"subscribe",method:"SubscribeToTask",params:{id:task.id}}));
    const reader = response.body!.getReader();
    expect((await reader.read()).done).toBe(false);
    publishA2AEvent(task.id,{statusUpdate:{status:{state:"TASK_STATE_COMPLETED"}}});
    expect(new TextDecoder().decode((await reader.read()).value)).toContain("TASK_STATE_COMPLETED");
    expect((await reader.read()).done).toBe(true);
    const revoked = a2aSseResponse("revoked",task,profile,capabilities).body!.getReader();
    await revoked.read();
    await removeA2AInboundToken(profile.id);
    publishA2AEvent(task.id,{artifactUpdate:{private:"must-not-deliver"}});
    expect(await revoked.read()).toEqual({done:true,value:undefined});
  });

  it("bounds simultaneous subscriptions and frees slots on disconnect", async () => {
    const {profile} = await createA2AInboundToken("subscription-limit","read");
    const task = await createA2ATask(`a2a:${profile.id}`,"read",{messageId:"limit",role:"ROLE_USER",parts:[{text:"inspect",mediaType:"text/plain"}]});
    const readers = Array.from({length:8},()=>a2aSseResponse("limit",task,profile,capabilities).body!.getReader());
    await Promise.all(readers.map(reader=>reader.read()));
    expect(a2aSseResponse("excess",task,profile,capabilities).status).toBe(429);
    await readers.pop()!.cancel();
    const freed = a2aSseResponse("freed",task,profile,capabilities);
    expect(freed.status).toBe(200);
    readers.push(freed.body!.getReader());
    await readers.at(-1)!.read();
    await removeA2AInboundToken(profile.id);
    expect((await Promise.all(readers.map(reader=>reader.read()))).every(row=>row.done)).toBe(true);
    const releases: Array<()=>void> = [];
    for(let i=0;i<64;i++) {
      const release = registerA2AStream(`global-fixture-${i}`,()=>{});
      expect(release).not.toBeNull(); releases.push(release!);
    }
    expect(registerA2AStream("global-excess",()=>{})).toBeNull();
    releases.forEach(release=>release());
  });

  it("closes subscriptions on request abort and an absolute deadline", async () => {
    const {profile} = await createA2AInboundToken("subscription-timeout","read");
    const task = await createA2ATask(`a2a:${profile.id}`,"read",{messageId:"timeout",role:"ROLE_USER",parts:[{text:"inspect",mediaType:"text/plain"}]});
    const abort = new AbortController();
    const disconnected = a2aSseResponse("abort",task,profile,capabilities,undefined,undefined,abort.signal).body!.getReader();
    await disconnected.read(); abort.abort();
    expect((await disconnected.read()).done).toBe(true);
    vi.useFakeTimers({toFake:["setTimeout","clearTimeout"]});
    try {
      const timed = a2aSseResponse("timeout",task,profile,capabilities).body!.getReader();
      await timed.read();
      await vi.advanceTimersByTimeAsync(5*60_000);
      expect((await timed.read()).done).toBe(true);
    } finally {vi.useRealTimers();}
  });
});

it("rejects excess streaming sends before creating or extending a task", async () => {
  const { token, profile } = await createA2AInboundToken("send-cap", "read");
  const { listA2ATaskRecordsForPrincipal } = await import("./tasks");
  const principal = `a2a:${profile.id}`;
  const message = { messageId: "m1", role: "ROLE_USER" as const,
    parts: [{ text: "inspect", mediaType: "text/plain" as const }] };
  const task = await createA2ATask(principal, "read", message);
  const before = await listA2ATaskRecordsForPrincipal(principal);
  const leases = Array.from({ length: 8 }, () => registerA2AStream(profile.id, () => {})!);
  runner.mockClear();
  try {
    for (const taskId of [undefined, task.id]) {
      const response = await handle(rpc(token, { jsonrpc: "2.0", id: 1,
        method: "SendStreamingMessage", params: { message: { ...message, taskId } } }));
      expect(response.status).toBe(429);
      expect(response.headers.get("retry-after")).toBe("60");
    }
    expect(await listA2ATaskRecordsForPrincipal(principal)).toEqual(before);
    expect(runner).not.toHaveBeenCalled();
  } finally { leases.forEach(release => release()); }
});

it("returns a reserved slot after a rejected continuation", async () => {
  const { token, profile } = await createA2AInboundToken("send-invalid", "read");
  const response = await handle(rpc(token, { jsonrpc: "2.0", id: 1, method: "SendStreamingMessage",
    params: { message: { messageId: "id", role: "ROLE_USER", taskId: "missing", parts: [{ text: "unit" }] } } }));
  expect((await response.json()).error.code).toBe(-32001);
  const leases = Array.from({ length: 8 }, () => registerA2AStream(profile.id, () => {}));
  try { expect(leases.every(Boolean)).toBe(true); }
  finally { leases.forEach(release => release?.()); }
});

it("settles a disconnected send before runner startup without leaking an active task", async () => {
  const { token, profile } = await createA2AInboundToken("pre-abort", "read");
  const principal = `a2a:${profile.id}`;
  const { listA2ATaskRecordsForPrincipal, isA2ATaskActive } = await import("./tasks");
  const task = await createA2ATask(principal, "read", { messageId: "abort", role: "ROLE_USER",
    parts: [{ text: "inspect", mediaType: "text/plain" }] });
  const req = rpc(token, { jsonrpc: "2.0", id: 1, method: "SendStreamingMessage", params: { message: { role: "ROLE_USER", messageId: "aborted", parts: [{ text: "inspect" }] } } });
  const signal = AbortSignal.abort();
  expect((await handle(new Request(req, { signal }))).status).toBe(408);
  runner.mockClear();
  const res = a2aSseResponse("canceled", task, profile, capabilities, "inspect", undefined, signal);
  await res.body!.getReader().read();
  await vi.waitFor(async () => {
    expect(isA2ATaskActive(task.id)).toBe(false);
    expect((await listA2ATaskRecordsForPrincipal(principal))[0].status.state).toBe("TASK_STATE_CANCELED");
  });
  expect(runner).not.toHaveBeenCalled();
});
