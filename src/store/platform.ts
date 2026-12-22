/** Platform API calls of one environment, through the local proxy (scripts/platform-proxy.mjs). */
import { platformRootOf } from "../api/environment";
import { platformTarget } from "../api/explorer";
import { Http, type Query } from "../api/http";
import type { Environment } from "./vault";

export const PROXY_KEY = "dmm.platformProxy";
const DEFAULT_PROXY = "http://127.0.0.1:8790";

export function savedProxy(): string {
  try {
    return localStorage.getItem(PROXY_KEY) || DEFAULT_PROXY;
  } catch {
    return DEFAULT_PROXY;
  }
}

export function platformHttp(env: Environment, proxy: string, query?: Query): Http {
  const target = platformTarget(env, platformRootOf);
  if ("error" in target) throw new Error(target.error);
  return new Http(proxy.trim().replace(/\/+$/, ""), target.token, undefined, env.readOnly === true, { headers: { "X-DMM-Target": target.root }, query });
}

/** The same error, or how to start the proxy when that is what is missing. */
export function explainProxy(message: string, proxy: string): string {
  return message.startsWith("Cannot reach") ? `Cannot reach the DMM platform proxy at ${proxy}. Start it on this machine with npm run proxy (see the README).` : message;
}
