// Per-request header store so route handlers and session auth can read the
// headers and cookies of the request that is currently running.

import { AsyncLocalStorage } from "node:async_hooks";
import { RequestCookies } from "./mso-fetch";

const requestHeadersStore = new AsyncLocalStorage<Headers>();

export function runWithRequestHeaders<T>(reqHeaders: Headers, fn: () => T): T {
  return requestHeadersStore.run(reqHeaders, fn);
}

export async function headers(): Promise<Headers> {
  return requestHeadersStore.getStore() ?? new Headers();
}

export async function cookies(): Promise<RequestCookies> {
  const h = requestHeadersStore.getStore() ?? new Headers();
  return new RequestCookies(h);
}
