import assert from "node:assert/strict";
import { expect } from "@playwright/test";

export async function checkIntegrationLayout(page, component) {
  const sections = component.getByRole("button",{name:"Integrations sections",exact:true});
  const providerNav = component.getByRole("navigation",{name:"Integrations sections",exact:true});
  for (const width of [660, 760]) {
    await page.setViewportSize({width,height:900});
    assert.equal(await sections.isVisible(), width === 660, "provider navigation fits the inline card");
    if (width === 660) {
      await expect(component.locator(".integration-settings-sidebar")).toHaveJSProperty("inert", true);
      await sections.click();
      await providerNav.getByRole("button",{name:"Convex",exact:true}).click();
      await component.getByRole("heading",{name:"Convex",exact:true}).waitFor();
      assert.equal(await sections.getAttribute("aria-expanded"),"false");
      await sections.click();
      await providerNav.getByRole("button",{name:"GitHub",exact:true}).click();
    }
    const card=component.locator('[data-connection-id="personal-github"]');
    await card.getByRole("heading",{name:"Personal GitHub account",exact:true}).waitFor();
    const layout = await card.locator(".identity-credential-status").evaluate(row => {
      const actions = [...row.querySelectorAll("button")].map(button => button.getBoundingClientRect());
      const value = row.querySelector("code");
      return {
        actionsAligned: actions.length === 3 && actions.every(rect => rect.top === actions[0].top),
        maskFits: value.scrollWidth <= value.clientWidth && value.getBoundingClientRect().height < 40,
        rowFits: row.scrollWidth <= row.clientWidth,
      };
    });
    assert.deepEqual(layout,{actionsAligned:true,maskFits:true,rowFits:true},"credential row fits at "+width+"px");
  }
  await page.setViewportSize({width:660,height:900});
  await sections.click();
  await page.setViewportSize({width:760,height:900});
  await providerNav.waitFor();
  // CSS exposes the wider navigation before ResizeObserver releases the drawer.
  await expect(component.locator(".integration-settings-content")).toHaveJSProperty("inert", false);
}
