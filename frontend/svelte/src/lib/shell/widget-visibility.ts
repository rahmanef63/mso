import { moveWidget, WIDGET_META, type WidgetId, type WidgetState } from "./widget-registry.ts";

// The registry retains all saved ids. Only widgets with a picker description have a renderer.
export const availableWidgets = WIDGET_META.filter((widget) => widget.description);
const available = new Set(availableWidgets.map((widget) => widget.id));

export function visibleWidgets(state: WidgetState): WidgetId[] {
  return state.enabled.filter((id) => available.has(id));
}

export function moveVisibleWidget(state: WidgetState, id: WidgetId, toIndex: number): WidgetState {
  const view = { ...state, enabled: visibleWidgets(state) };
  const moved = moveWidget(view, id, toIndex);
  if (moved === view) return state;

  // Map the visible positions back to persisted slots without discarding dormant cards.
  let index = 0;
  return { ...state, enabled: state.enabled.map((key) => available.has(key) ? moved.enabled[index++]! : key) };
}
