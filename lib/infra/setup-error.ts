import type { InfraProviderId } from "./types";

export class SetupError extends Error {
  readonly code: string;
  readonly status: number;
  readonly detail?: string;
  readonly field?: string;
  remainingAttempts?: number;
  auditTarget?: { principal: string; provider: InfraProviderId; connection: string; user: string };
  /** `detail` is a provider-safe status string (never a credential or response body). */
  constructor(code: string, status: number, detail?: string, field?: string) { super(code); this.code = code; this.status = status; this.detail = detail; this.field = field; }
}
