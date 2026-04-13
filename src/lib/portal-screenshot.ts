// ── Portal screenshot helper (reuses cached session cookies) ──────────────────

import { mkdir, writeFile } from "fs/promises";
import { join } from "path";
import { getPortalCookies } from "./portal-auth";

const PORTAL_URL = process.env.PORTAL_URL;

export interface ScreenshotResult {
  screenshotUrl: string;
  path: string;
}

export async function takePortalScreenshot(path = "/"): Promise<ScreenshotResult> {
  const cookies = await getPortalCookies();

  const puppeteer = await import("puppeteer");
  const browser = await puppeteer.default.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage"],
  });

  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });

    // Inject cached session cookies so no re-login needed
    await page.setCookie(...cookies);

    const targetUrl = path.startsWith("http") ? path : `${PORTAL_URL}${path}`;
    await page.goto(targetUrl, { waitUntil: "networkidle2", timeout: 30_000 });

    const screenshotDir = join(process.cwd(), "public", "screenshots");
    await mkdir(screenshotDir, { recursive: true });
    const filename = `screenshot-${Date.now()}.png`;
    const buffer = (await page.screenshot({ fullPage: false })) as Buffer;
    await writeFile(join(screenshotDir, filename), buffer);

    return { screenshotUrl: `/screenshots/${filename}`, path };
  } finally {
    await browser.close();
  }
}
