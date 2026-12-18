import { mkdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Browser, Page } from "playwright";
import { installOverlay } from "./overlay.js";

export interface ProofOptions {
  /** Folder for screenshots and video. */
  outDir: string;
  /** Record a video of the whole run. */
  video: boolean;
  /** Show the browser window instead of running headless. */
  headed?: boolean;
  viewport?: { width: number; height: number };
}

export interface CriterionPage {
  page: Page;
  /** Close this criterion's context. Video, when recorded, is saved beside the screenshots. */
  close(): Promise<{ video?: string }>;
}

export interface ProofSession {
  browser: Browser;
  outDir: string;
  /** A fresh browser context, so one scenario cannot leak storage into the next. */
  openPage(): Promise<CriterionPage>;
  /** Screenshot the page; returns the file path. */
  screenshot(page: Page, name: string): Promise<string>;
  /** Close the browser after every criterion context has been closed. */
  close(): Promise<void>;
}

/** Start a Chromium session for a proof run. */
export async function startProofSession(opts: ProofOptions): Promise<ProofSession> {
  const { chromium } = await import("playwright");
  // Start each run with a clean proof folder.
  await rm(opts.outDir, { recursive: true, force: true });
  await mkdir(opts.outDir, { recursive: true });
  const browser = await chromium.launch({ headless: !opts.headed });
  let shot = 0;
  let videoN = 0;

  return {
    browser,
    outDir: opts.outDir,
    async openPage() {
      const context = await browser.newContext({
        viewport: opts.viewport ?? { width: 1280, height: 800 },
        ...(opts.video ? { recordVideo: { dir: path.join(opts.outDir, "video") } } : {}),
      });
      context.setDefaultTimeout(5000);
      await installOverlay(context);
      const page = await context.newPage();
      return {
        page,
        async close() {
          const video = page.video();
          await context.close();
          if (!video) return {};
          videoN += 1;
          const target = path.join(opts.outDir, videoN === 1 ? "run.webm" : `criterion-${videoN}.webm`);
          await rename(await video.path(), target);
          return { video: target };
        },
      };
    },
    async screenshot(page, name) {
      shot += 1;
      const file = path.join(opts.outDir, `${String(shot).padStart(2, "0")}-${slug(name)}.png`);
      await page.screenshot({ path: file, fullPage: true });
      return file;
    },
    async close() {
      await rm(path.join(opts.outDir, "video"), { recursive: true, force: true });
      await browser.close();
    },
  };
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shot";
}
