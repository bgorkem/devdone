import { lstat, readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext, Page } from "playwright";
import { checkDirectoryPath } from "../output.js";
import { canonicalJson, sha256Bytes } from "../provenance/hash.js";
import { resolveRegularFileInsideDir } from "../provenance/manifest.js";
import { exactKeys } from "./contracts.js";

/**
 * Launch exploration without inheriting provider credentials. Hosted Ubuntu
 * runners can use installed Chrome's sandbox profile. Never retry unsandboxed.
 */
export async function launchExplorationBrowser() {
  const { chromium } = await import("playwright");
  const channel = process.env.DEVDONE_EXPLORATION_BROWSER === "chrome" ? "chrome" : undefined;
  return chromium.launch({
    env: {}, chromiumSandbox: true, channel,
    // Chrome can preconnect before a Playwright route sees a navigation.
    // Use an unresolvable proxy even for loopback, with no direct fallback.
    args: [
      "--proxy-server=http://offline.invalid:80",
      "--proxy-bypass-list=<-loopback>",
      "--host-resolver-rules=MAP * ~NOTFOUND",
      "--disable-quic",
      "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
    ],
  });
}

const entry = "https://app.devdone.invalid/";
const types = new Map([
  [".html", "text/html; charset=utf-8"], [".js", "text/javascript"], [".mjs", "text/javascript"],
  [".css", "text/css"], [".svg", "image/svg+xml"], [".png", "image/png"], [".jpg", "image/jpeg"],
  [".jpeg", "image/jpeg"], [".webp", "image/webp"], [".gif", "image/gif"], [".ico", "image/x-icon"],
  [".woff", "font/woff"], [".woff2", "font/woff2"], [".avif", "image/avif"],
]);
const csp = [
  "default-src 'none'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self' data:", "base-uri 'none'", "form-action 'none'",
  "frame-src 'none'", "worker-src 'none'", "connect-src 'none'", "object-src 'none'",
  "sandbox allow-scripts allow-same-origin allow-forms",
].join("; ");

/** A reviewer supplies a stable readiness landmark and explicitly vouches for table completeness. */
export interface AppPolicy {
  ready: { role: "heading" | "button" | "textbox"; name: string };
  completeTable: boolean;
}

/** Validate the optional app policy both before launch and during offline replay. */
export function validateAppPolicy(policy: AppPolicy) {
  if (!exactKeys(policy, ["ready", "completeTable"]) || !exactKeys(policy.ready, ["role", "name"])
      || !["heading", "button", "textbox"].includes(policy.ready.role)
      || typeof policy.ready.name !== "string" || !policy.ready.name.trim() || policy.ready.name.length > 512
      || typeof policy.completeTable !== "boolean") throw new Error("Invalid app policy");
}

/** An immutable snapshot exposes only its digest, reviewed policy and offline mounting operation. */
export interface StaticApp {
  digest: string;
  policy: AppPolicy;
  mount(page: Page, fail: () => void): Promise<void>;
}

/** The single-document pilot and a snapshot use the same journal and evidence reducer. */
export type Fixture = string | StaticApp;

/** Identify the exact bytes being exercised, including JS, styles and asset paths. */
export function buildDigest(fixture: Fixture) {
  return typeof fixture === "string" ? sha256Bytes(fixture) : fixture.digest;
}

/**
 * Snapshot a trusted production build before Chromium starts. File paths from
 * browser requests never reach the filesystem. Reject links, unexpected file
 * types and oversized trees rather than guessing which content may be public.
 * @param directory Dedicated public build output containing index.html.
 * @param policy Reviewed signals for this particular application.
 */
export async function snapshotApp(directory: string, policy: AppPolicy): Promise<StaticApp> {
  validateAppPolicy(policy);
  const reviewed = Object.freeze({ ready: Object.freeze({ ...policy.ready }), completeTable: policy.completeTable });
  const root = path.resolve(directory);
  if (!directory.trim() || root === path.parse(root).root) throw new Error("Expected a build directory");
  await checkDirectoryPath(root);
  const files = new Map<string, { contentType: string; body: Buffer }>();
  const hashes: Record<string, string> = {};
  let bytes = 0;
  let entries = 0;

  /** Read each permitted file once and charge the whole directory against shared bounds. */
  async function visit(relative: string, depth: number) {
    if (depth > 8) throw new Error("Build tree too deep");
    for (const item of await readdir(path.join(root, relative), { withFileTypes: true })) {
      if (++entries > 512 || !/^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(item.name)) {
        throw new Error("Unsupported build entry");
      }
      const name = relative + item.name;
      if (item.isDirectory()) {
        await visit(name + "/", depth + 1);
        continue;
      }
      const type = types.get(path.extname(name).toLowerCase());
      if (!item.isFile() || !type || (type.startsWith("text/html") && name !== "index.html")) {
        throw new Error("Expected static assets only");
      }
      const file = await resolveRegularFileInsideDir(root, name);
      const info = await lstat(file);
      bytes += info.size;
      if (info.nlink !== 1 || info.size > 8 * 1024 * 1024 || bytes > 32 * 1024 * 1024) {
        throw new Error("Linked or oversized build asset");
      }
      const body = await readFile(file);
      if (body.length !== info.size) throw new Error("Build changed during capture");
      hashes[name] = sha256Bytes(body);
      files.set(new URL(name === "index.html" ? "/" : name, entry).href, { contentType: type, body });
    }
  }
  await visit("", 0);
  if (!files.has(entry)) throw new Error("Missing index.html");
  const digest = sha256Bytes(canonicalJson(hashes));
  return Object.freeze({
    digest, policy: reviewed,
    /** Fulfill a single top-level document and its static resources from memory. */
    async mount(page: Page, fail: () => void) {
      const context = page.context();
      let opened = false;
      await context.route("**/*", async route => {
        const request = route.request();
        const url = request.url();
        const resource = files.get(url);
        const initial = !opened && url === entry && request.isNavigationRequest();
        const asset = opened && url !== entry && !request.isNavigationRequest()
          && ["script", "stylesheet", "image", "font"].includes(request.resourceType());
        if (request.method() !== "GET" || !resource || !(initial || asset)
            || request.frame() !== page.mainFrame()) {
          fail();
          return route.abort();
        }
        opened = true;
        await route.fulfill({ ...resource, headers: {
          "Content-Security-Policy": csp, "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer", "X-DNS-Prefetch-Control": "off",
        } });
      });
      await page.goto(entry, { waitUntil: "load", timeout: 10000 });
    },
  });
}

/**
 * Load one fixture into an offline context. Refuse secondary pages, frames,
 * sockets and downloads. A policy violation invalidates further observations.
 */
export async function openFixture(context: BrowserContext, fixture: Fixture, fail: () => void) {
  // Install before the initial document, including the about:blank document
  // used by setContent. Peer connections can send traffic outside HTTP routing.
  await context.exposeFunction("__devdoneBlocked", fail);
  await context.addInitScript(() => {
    const blocked = (window as unknown as { __devdoneBlocked: () => void }).__devdoneBlocked;
    for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
      Object.defineProperty(window, name, {
        configurable: false, writable: false,
        value: function disabledNetworkAPI() {
          blocked();
          throw new DOMException("Network API disabled in exploration", "NotAllowedError");
        },
      });
    }
  });
  const page = await context.newPage();
  context.on("page", extra => { fail(); void extra.close().catch(() => {}); });
  page.on("pageerror", fail);
  page.on("crash", fail);
  page.on("frameattached", fail);
  page.on("download", download => { fail(); void download.cancel().catch(() => {}); });
  await context.routeWebSocket(/.*/, socket => { fail(); return socket.close(); });
  if (typeof fixture === "string") {
    await page.setContent(fixture);
  } else {
    await page.addInitScript(() => {
      const blocked = (window as unknown as { __devdoneBlocked: () => void }).__devdoneBlocked;
      document.addEventListener("securitypolicyviolation", () => blocked());
      window.open = () => { blocked(); return null; };
      document.addEventListener("click", event => {
        if (event.target instanceof Element && event.target.closest("a[download], a[target='_blank']")) {
          event.preventDefault();
          blocked();
        }
      }, true);
      if (navigator.serviceWorker) {
        navigator.serviceWorker.register = async () => {
          blocked();
          throw new Error("Service workers are disabled");
        };
      }
    });
    page.on("framenavigated", frame => {
      if (frame !== page.mainFrame() || frame.url() !== entry) fail();
    });
    await fixture.mount(page, fail);
  }
  return page;
}
