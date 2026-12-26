import { mkdtemp, rename, rm } from "node:fs/promises";
import path from "node:path";
import type { Page } from "playwright";
import { installOverlay } from "./overlay.js";

interface ProofOptions {
  /** Folder for screenshots and video. */
  outDir: string;
  /** Record a video of the whole run. */
  video: boolean;
  /** Show the browser window instead of running headless. */
  headed?: boolean;
}

interface CriterionPage {
  page: Page;
  /** Close this criterion's context. Video, when recorded, is saved beside the screenshots. */
  close(): Promise<{ video?: string }>;
}

interface ProofSession {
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
  const videoDir = opts.video ? await mkdtemp(path.join(opts.outDir, ".video-")) : undefined;
  const browser = await chromium.launch({ headless: !opts.headed });
  let shot = 0;
  let videoN = 0;

  return {
    async openPage() {
      const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        ...(videoDir ? { recordVideo: { dir: videoDir } } : {}),
      });
      let page: Page;
      try {
        context.setDefaultTimeout(5000);
        await installOverlay(context);
        page = await context.newPage();
      } catch (error) {
        await context.close();
        throw error;
      }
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
      await browser.close();
      if (videoDir) await rm(videoDir, { recursive: true, force: true });
    },
  };
}

function slug(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "shot";
}
