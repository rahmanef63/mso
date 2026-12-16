import { mount, unmount, type ComponentProps } from "svelte";
import ManagerProviderNavigation from "./ManagerProviderNavigation.svelte";

export function mountProviderNavigation(
  target: HTMLElement,
  props: ComponentProps<typeof ManagerProviderNavigation>,
) {
  const navigation = mount(ManagerProviderNavigation, { target, props });
  return {
    select: navigation.select,
    filter: navigation.filter,
    dispose: () => void unmount(navigation),
  };
}
