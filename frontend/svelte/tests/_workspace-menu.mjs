/** Opens the Integrations workspace dropdown. */
export async function openWorkspaces(page) {
  const menu = page.getByRole("menu", { name: "Workspaces" });
  if (!await menu.count()) await page.getByRole("button", { name: /^(Workspace: |Choose a workspace)/ }).click();
  await menu.waitFor();
  return menu;
}

/** Picks one credential owner by its visible label. */
export async function pickWorkspace(page, label) {
  const menu = await openWorkspaces(page);
  await menu.getByRole("menuitemradio", { name: new RegExp(`^${label}\\b`) }).click();
  await menu.waitFor({ state: "detached" });
}
