// ── Portal API helper (GET-only, cookie-based session) ────────────────────────

import { getPortalCookies, cookieHeader } from "./portal-auth";

const PORTAL_URL = process.env.PORTAL_URL;

export async function portalGet(
  path: string,
  params?: Record<string, string>,
): Promise<unknown> {
  const cookies = await getPortalCookies();
  const url = new URL(path.startsWith("http") ? path : `${PORTAL_URL}${path}`);
  if (params) Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));

  const res = await fetch(url.toString(), {
    method: "GET",
    headers: {
      Cookie: cookieHeader(cookies),
      Accept: "application/json",
    },
  });

  if (!res.ok) throw new Error(`Portal GET ${url.pathname} → ${res.status}`);

  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { raw: text.slice(0, 5000) };
  }
}
