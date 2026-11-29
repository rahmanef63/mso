// Screenshot capture and PNG analysis for the Apple shell acceptance harness.
//
// A capture is only evidence if it has real content at the asked-for size, so the analysis
// rejects a blank, single-colour or wrongly sized image instead of trusting the fact that a
// file exists.
import { join } from "node:path";

export async function analysePng(file, expected) {
  const sharp = (await import("sharp")).default;
  const meta = await sharp(file).metadata();
  const image = sharp(file).removeAlpha().resize(320, 320, { fit: "inside" });
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  const buckets = new Set();
  const luminance = [];
  for (let i = 0; i < data.length; i += info.channels) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    buckets.add(`${r >> 3},${g >> 3},${b >> 3}`);
    luminance.push(0.2126 * r + 0.7152 * g + 0.0722 * b);
  }
  const mean = luminance.reduce((a, v) => a + v, 0) / luminance.length;
  const variance = luminance.reduce((a, v) => a + (v - mean) ** 2, 0) / luminance.length;
  return {
    width: meta.width ?? 0,
    height: meta.height ?? 0,
    dimensionsMatchViewport: expected ? meta.width === expected.width && meta.height === expected.height : null,
    distinctColourBuckets: buckets.size,
    brightnessSpread: Number(Math.sqrt(variance).toFixed(2)),
  };
}

export async function shoot(page, report, outDir, name, description, viewport) {
  const file = `${name}.png`;
  const target = join(outDir, file);
  await page.screenshot({ path: target, animations: "disabled" });
  report.screenshots.push({ name, file, description, viewport, path: target });
}
