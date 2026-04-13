// ── Portal session (login via browser, cache cookies) ─────────────────────────

import type { Cookie } from "puppeteer";

const PORTAL_URL = process.env.PORTAL_URL;
const PORTAL_USERNAME = process.env.PORTAL_USERNAME;
const PORTAL_PASSWORD = process.env.PORTAL_PASSWORD;

interface SessionCache {
  cookies: Cookie[];
  expires_at: number;
}

let _session: SessionCache | null = null;

export async function getPortalCookies(): Promise<Cookie[]> {
  if (_session && Date.now() < _session.expires_at) return _session.cookies;

  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const page = await browser.newPage();
    await page.goto(PORTAL_URL, { waitUntil: "networkidle2", timeout: 30_000 });

    // Fill login form (works for Keycloak-style and custom login pages)
    await page.waitForSelector("input[name='username'], input[type='text']", { timeout: 10_000 });
    await page.type("input[name='username'], input[type='text']", PORTAL_USERNAME);
    await page.type("input[name='password'], input[type='password']", PORTAL_PASSWORD);
    await Promise.all([
      page.waitForNavigation({ waitUntil: "networkidle2", timeout: 30_000 }),
      page.click("button[type='submit'], input[type='submit']"),
    ]);

    const cookies = await page.cookies();
    // Cache for 30 minutes
    _session = { cookies, expires_at: Date.now() + 30 * 60 * 1000 };
    return cookies;
  } finally {
    await browser.close();
  }
}

export function cookieHeader(cookies: Cookie[]): string {
  return cookies.map((c) => `${c.name}=${c.value}`).join("; ");
}
