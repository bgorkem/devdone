import { mkdir } from "node:fs/promises";
import path from "node:path";
import type { Browser, BrowserContext, Page } from "playwright";

export interface ProofOptions {
  /** Folder for screenshots and video. Default: .devdone/proof */
  outDir: string;
  /** Record a video of the whole run. */
  video: boolean;
  viewport?: { width: number; height: number };
}

export interface ProofSession {
  browser: Browser;
  context: BrowserContext;
  page: Page;
  outDir: string;
  /** Screenshot the page; returns the file path. */
  screenshot(name: string): Promise<string>;
  /** Close everything; returns the saved video path when recording. */
  close(): Promise<{ video?: string }>;
}

/**
 * Start a headless Chromium session for a proof run.
 * Playwright is imported lazily so the parser and comment commands work
 * without browsers installed.
 */
export async function startProofSession(opts: ProofOptions): Promise<ProofSession> {
  const { chromium } = await import("playwright");
  await mkdir(opts.outDir, { recursive: true });
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({
    viewport: opts.viewport ?? { width: 1280, height: 800 },
    ...(opts.video ? { recordVideo: { dir: path.join(opts.outDir, "video") } } : {}),
  });
  const page = await context.newPage();
  let shot = 0;

  return {
    browser,
    context,
    page,
    outDir: opts.outDir,
    async screenshot(name: string) {
      shot += 1;
      const file = path.join(opts.outDir, `${String(shot).padStart(2, "0")}-${slug(name)}.png`);
      await page.screenshot({ path: file, fullPage: true });
      return file;
    },
    async close() {
      const video = page.video();
      await context.close(); // finalises the video file
      const videoPath = video ? await video.path() : undefined;
      await browser.close();
      return videoPath ? { video: videoPath } : {};
    },
  };
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shot";
}
