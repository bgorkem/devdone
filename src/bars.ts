import type { Page } from "playwright";

export type BarReading = { amount: number; precision: number };
export type BarGap = { gap: string };

/**
 * Read one named bar from the settled plot. The expected amount is not an
 * input: the category identifies the bar, the axis calibrates the scale, and
 * the endpoint is measured in the screenshot.
 */
export async function measureBar(page: Page, category: string): Promise<BarReading | BarGap> {
  const labels = page.getByText(category, { exact: true }).filter({ visible: true });
  const count = await labels.count();
  if (count !== 1) {
    return { gap: count ? `ambiguous bar label ${category}` : `no bar labelled ${category}` };
  }
  const label = labels.first();
  await label.scrollIntoViewIfNeeded();

  const chart = label.locator("xpath=ancestor::*[self::figure or @role='figure' or @role='region' or @role='img'][1]");
  const scope = (await chart.count()) === 1 ? chart : page.locator("body");
  const chartBox = await scope.boundingBox();
  const labelBox = await label.boundingBox();
  if (!chartBox || !labelBox) return { gap: `chart for ${category} is not visible` };

  const ticks = uniqueTicks(await scope.evaluate((root) => {
    const tickRe = /^(\p{Sc})?\s*(-?\d[\d,]*(?:\.\d+)?)$/u;
    const found: { value: number; y: number; x: number; width: number; height: number; top: number }[] = [];
    for (const el of Array.from(root.querySelectorAll("*"))) {
      if (!(el instanceof HTMLElement) || el.children.length) continue;
      if (!el.checkVisibility({ visibilityProperty: true })) continue;
      const match = tickRe.exec((el.textContent ?? "").trim());
      if (!match) continue;
      const rect = el.getBoundingClientRect();
      found.push({
        value: Number(match[2]!.replace(/,/g, "")),
        y: rect.top + rect.height / 2,
        x: rect.left,
        top: rect.top,
        width: rect.width,
        height: rect.height,
      });
    }
    return found;
  }));
  if (ticks.length < 2) return { gap: "axis ticks are unreadable" };

  const ordered = [...ticks].sort((a, b) => a.y - b.y);
  const top = ordered[0]!;
  const bottom = ordered[ordered.length - 1]!;
  if (top.y === bottom.y || top.value === bottom.value) return { gap: "axis ticks are unreadable" };
  const unitsPerPixel = (bottom.value - top.value) / (top.y - bottom.y);
  if (!Number.isFinite(unitsPerPixel) || unitsPerPixel === 0) return { gap: "axis ticks are unreadable" };

  const zero = ticks.find((tick) => tick.value === 0);
  const baselineY = zero ? zero.y : bottom.y - bottom.value / unitsPerPixel;
  const precision = Math.abs(unitsPerPixel);

  // Tick labels can sit on the plot edge and overflow the figure box.
  let box = chartBox;
  for (const tick of ticks) box = union(box, { x: tick.x, y: tick.top, width: tick.width, height: tick.height });
  box = union(box, labelBox);

  const png = await page.screenshot({
    clip: box,
    type: "png",
    scale: "css",
  });
  const image = await readPixels(page, png);
  const scaleX = image.width / box.width;
  const scaleY = image.height / box.height;
  const x = Math.round((labelBox.x + labelBox.width / 2 - box.x) * scaleX);
  const baseline = Math.round((baselineY - box.y) * scaleY);
  // The category label sits under the bar. Start the scan above that text so
  // the letters cannot be mistaken for the drawn endpoint.
  const scanFrom = Math.min(baseline, Math.round((labelBox.y - box.y) * scaleY) - 1);
  if (x < 0 || x >= image.width || scanFrom < 0 || baseline >= image.height) {
    return { gap: `bar labelled ${category} is outside the plot` };
  }

  const background = modeColor(image);
  const endpoint = barEndpoint(image, x, scanFrom, background);
  if (endpoint === undefined) return { gap: `no drawn bar for ${category}` };

  const amount = (baseline - endpoint) / scaleY * unitsPerPixel;
  return { amount, precision };
}

function union(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number },
) {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return {
    x,
    y,
    width: Math.max(a.x + a.width, b.x + b.width) - x,
    height: Math.max(a.y + a.height, b.y + b.height) - y,
  };
}

function uniqueTicks<T extends { value: number; y: number }>(ticks: T[]) {
  const byValue = new Map<number, T>();
  for (const tick of ticks) {
    if (!Number.isFinite(tick.value)) continue;
    const prior = byValue.get(tick.value);
    if (prior && Math.abs(prior.y - tick.y) > 1) return [];
    byValue.set(tick.value, tick);
  }
  return [...byValue.values()];
}

async function readPixels(page: Page, png: Buffer) {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + b64;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = img.width;
    canvas.height = img.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, img.width, img.height).data;
    return { width: img.width, height: img.height, data: Array.from(data) };
  }, png.toString("base64"));
}

type Image = { width: number; height: number; data: number[] };

function pixel(image: Image, x: number, y: number): [number, number, number] {
  const i = (y * image.width + x) * 4;
  return [image.data[i] ?? 0, image.data[i + 1] ?? 0, image.data[i + 2] ?? 0];
}

function dist(a: [number, number, number], b: [number, number, number]) {
  return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
}

function modeColor(image: Image): [number, number, number] {
  const counts = new Map<string, number>();
  for (let y = 0; y < image.height; y += 2) {
    for (let x = 0; x < image.width; x += 2) {
      const [r, g, b] = pixel(image, x, y);
      const key = `${r},${g},${b}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
  let best = "255,255,255";
  let n = 0;
  for (const [key, count] of counts) {
    if (count > n) {
      best = key;
      n = count;
    }
  }
  const [r, g, b] = best.split(",").map(Number);
  return [r ?? 255, g ?? 255, b ?? 255];
}

function barEndpoint(image: Image, x: number, baseline: number, background: [number, number, number]) {
  const painted = (y: number) => {
    for (const dx of [-1, 0, 1]) {
      const xx = x + dx;
      if (xx < 0 || xx >= image.width) continue;
      if (dist(pixel(image, xx, y), background) > 40) return true;
    }
    return false;
  };
  let y = Math.min(baseline, image.height - 1);
  while (y > 0 && !painted(y)) y -= 1;
  if (!painted(y)) return undefined;
  while (y > 0 && painted(y - 1)) y -= 1;
  return y;
}
