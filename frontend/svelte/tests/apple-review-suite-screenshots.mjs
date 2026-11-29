// Screenshot validation: a capture fails unless its dimensions match the viewport and its
// pixel variance proves real content, so a blank or cropped capture cannot pass.

export async function validateScreenshots({ report, outDir, analysePng, path }) {
  for (const shot of report.screenshots) {
    const file = path.join(outDir, shot.file);
    const stats = await analysePng(file, shot.viewport);
    const flat = stats.distinctColourBuckets < 12 || stats.lumaStdDev < 1.5;
    const wrongSize = stats.dimensionsMatchViewport === false;
    shot.stats = stats;
    shot.status = flat || wrongSize ? "fail" : "pass";
    if (flat || wrongSize) {
      report.defects.push({
        check: `screenshot@${shot.name}`,
        reason: flat ? "screenshot is blank or single-colour" : "screenshot dimensions do not match the viewport",
        ...stats,
      });
    }
  }
  return report.screenshots.every((s) => s.status === "pass");
}
