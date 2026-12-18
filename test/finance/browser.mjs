import { chromium } from "playwright";
import { agentMapper } from "../../dist/agent.js";
import { parseCriteria } from "../../dist/parse-criteria.js";

// Use the production build with a real origin and no shared port or backend.
export async function finance(t) {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = "https://finance.test/";
  await page.route("**/*", route => {
    const request = new URL(route.request().url());
    const file = request.pathname === "/" ? "/index.html" : request.pathname;
    if (request.origin + "/" !== url || !/^\/(index\.html|assets\/[\w.-]+)$/.test(file)) return route.abort();
    return route.fulfill({ path: `reference/finance-tracker/dist${file}` });
  });
  return {
    page, url,
    run(text, options = {}) {
      return agentMapper.run(page, { url, overlay: false, ...options }, parseCriteria(text)[0]);
    },
  };
}
