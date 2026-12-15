import type { V3ErrorCode } from "./v3-types";

export interface V3SuccessEnvelope<T = unknown> {
  ok: true;
  action: string;
  data: T;
  meta: { duration_ms: number; truncated: boolean; [k: string]: unknown };
}

export interface V3ErrorEnvelope {
  ok: false;
  error: {
    code: V3ErrorCode;
    message: string;
    retryable: boolean;
    details?: Record<string, unknown>;
  };
}

export function v3Ok<T>(
  action: string,
  data: T,
  meta: { duration_ms?: number; truncated?: boolean; [k: string]: unknown } = {},
): V3SuccessEnvelope<T> {
  const { duration_ms = 0, truncated = false, ...rest } = meta;
  return { ok: true, action, data, meta: { duration_ms, truncated, ...rest } };
}

export function v3Err(
  code: V3ErrorCode,
  message: string,
  retryable = false,
  details?: Record<string, unknown>,
): V3ErrorEnvelope {
  return {
    ok: false,
    error: { code, message, retryable, ...(details ? { details } : {}) },
  };
}

export class V3ActionError extends Error {
  code: V3ErrorCode;
  retryable: boolean;
  details?: Record<string, unknown>;
  protocolError?: boolean;

  constructor(
    code: V3ErrorCode,
    message: string,
    options: { retryable?: boolean; details?: Record<string, unknown>; protocolError?: boolean } | boolean = {},
    details?: Record<string, unknown>,
    protocolError?: boolean,
  ) {
    super(message);
    this.name = "V3ActionError";
    this.code = code;
    if (typeof options === "boolean") {
      this.retryable = options;
      this.details = details;
      this.protocolError = protocolError;
    } else {
      this.retryable = options.retryable ?? false;
      this.details = options.details;
      this.protocolError = options.protocolError;
    }
  }
}
