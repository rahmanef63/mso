// Only for fields intended to become public. Never log the input or matches.
const SERVICE_TOKEN = /\b(?:gh[pousr]_|github_pat_|vcp_|sk-(?:live-|proj-)?|(?:sk|rk)_(?:live|test)_)[A-Za-z0-9_-]{16,}/;
const PRIVATE_MATERIAL = /\b(?:prod|dev|preview):[\w:-]+\|[^\s|]+|-----BEGIN [^\r\n-]*PRIVATE KEY-----/;
const AUTH = /\b(?:Bearer|Basic)\s+\S+|\b[a-z][\w+.-]*:\/\/[^\s/]+:[^\s/]+@|[?&](?:token|api[_-]?key|access[_-]?token|password)=[^&\s]+/i;
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]+/;

export function looksLikeCredential(input: string) {
  return SERVICE_TOKEN.test(input) || PRIVATE_MATERIAL.test(input) || AUTH.test(input) || JWT.test(input);
}
