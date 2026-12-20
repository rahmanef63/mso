import { createHash } from "node:crypto";
import { embedSkillText, SKILL_EMBEDDING_VERSION } from "./semantic";

// Only derived vectors survive a request. Always redo discovery, trust and
// authorization before looking up content. Never cache a ranking or recipe.
export function createVectorIndex(capacity = 512, now = Date.now) {
  const vectors = new Map<string, { vector: number[]; expires: number }>();
  return (partition: string, identity: string, text: string) => {
    const key = createHash("sha256").update(JSON.stringify([
      SKILL_EMBEDDING_VERSION, partition, identity, text,
    ])).digest("hex");
    const item = vectors.get(key);
    const at = now();
    if (item && item.expires > at) return item.vector;
    const vector = embedSkillText(text);
    if (vectors.size >= capacity) vectors.delete(vectors.keys().next().value!);
    vectors.set(key, { vector, expires: at + 30_000 });
    return vector;
  };
}

export const documentVector = createVectorIndex();
