// At most one outstanding request. Responses cannot be reused on another
// connection. Bad framing invalidates the channel, including any pending grant.
export async function serveFrames(reader, writer, decide) {
  let pending = Buffer.alloc(0);
  for await (const chunk of reader) {
    pending = Buffer.concat([pending, chunk]);
    if (pending.length > 40 * 1024) throw new Error("oversized admission frame");
    const end = pending.indexOf(10);
    if (end < 0) continue;
    if (end !== pending.length - 1) throw new Error("unexpected admission frame");
    const decision = await decide(JSON.parse(pending.subarray(0, end).toString()));
    pending = Buffer.alloc(0);
    writer.write(JSON.stringify(decision) + "\n");
  }
}
