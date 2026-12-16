// The accessible controls reflect the width of the Integrations window,
// which may be narrower than the browser in any shell.
export async function openSnapshots(page) {
  const button = page.getByRole("button", { name: "Convex snapshots", exact: true });
  const picker = page.getByRole("combobox", { name: "Integration tools", exact: true });
  await button.or(picker).first().waitFor({ state: "visible" });
  if (await picker.isVisible()) await picker.selectOption({ label: "Convex snapshots" });
  else await button.click();
}
