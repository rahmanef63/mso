type Point = { x: number; y: number };
export type Camera = Point & { zoom: number };

export function fitCamera(box: Point & { w: number; h: number }, width: number, height: number, limit = 1.15): Camera {
  const zoom = Math.min(limit, Math.max(1, width) / box.w, Math.max(1, height) / box.h);
  return { zoom, x: (width - box.w * zoom) / 2 - box.x * zoom, y: (height - box.h * zoom) / 2 - box.y * zoom };
}

export function scaleCamera(camera: Camera, anchor: Point, factor: number): Camera {
  const zoom = Math.max(Math.min(camera.zoom, 0.05), Math.min(3, camera.zoom * factor));
  const change = 1 - zoom / camera.zoom;
  return { zoom, x: camera.x + (anchor.x - camera.x) * change, y: camera.y + (anchor.y - camera.y) * change };
}

export function revealCamera(camera: Camera, viewport: DOMRectReadOnly, target: DOMRectReadOnly, inset = 8): Camera {
  const offset = (start: number, end: number, near: number, far: number) => {
    if (end - start > far - near) return (near + far - start - end) / 2;
    if (start < near) return near - start;
    if (end > far) return far - end;
    return 0;
  };
  return {
    ...camera,
    x: camera.x + offset(target.left, target.right, viewport.left + inset, viewport.right - inset),
    y: camera.y + offset(target.top, target.bottom, viewport.top + inset, viewport.bottom - inset),
  };
}

type Wheel = Pick<WheelEvent, "ctrlKey" | "metaKey" | "shiftKey" | "deltaMode" | "deltaX" | "deltaY">;

export function wheelCamera(camera: Camera, anchor: Point, event: Wheel, page: number): Camera {
  const unit = event.deltaMode === 2 ? page : event.deltaMode === 1 ? 16 : 1;
  const dx = event.deltaX * unit, dy = event.deltaY * unit;
  if (event.ctrlKey || event.metaKey) return scaleCamera(camera, anchor, Math.exp(-dy / 500));
  const sideways = event.shiftKey && dx === 0;
  return { ...camera, x: camera.x - (sideways ? dy : dx), y: camera.y - (sideways ? 0 : dy) };
}

type Controls = {
  read: () => Camera;
  write: (camera: Camera) => void;
  fit: () => void;
  drag?: (id: string) => ((dx: number, dy: number) => void) | undefined;
};

export function graphGestures(svg: SVGSVGElement, { read, write, fit, drag }: Controls) {
  const events = new AbortController();
  const { signal } = events;
  const pointers = new Map<number, Point>();
  let start: Point | undefined;
  let move: ReturnType<NonNullable<Controls["drag"]>>;
  let moved = false;

  function local(e: PointerEvent | WheelEvent) {
    const rect = svg.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }

  svg.addEventListener("wheel", e => {
    if (!e.deltaX && !e.deltaY) return;
    e.preventDefault();
    write(wheelCamera(read(), local(e), e, svg.clientHeight));
  }, { signal, passive: false });

  svg.addEventListener("keydown", e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const camera = read();
    const center = { x: svg.clientWidth / 2, y: svg.clientHeight / 2 };
    switch (e.key.toLowerCase()) {
      case "arrowleft": write({ ...camera, x: camera.x + 40 }); break;
      case "arrowright": write({ ...camera, x: camera.x - 40 }); break;
      case "arrowup": write({ ...camera, y: camera.y + 40 }); break;
      case "arrowdown": write({ ...camera, y: camera.y - 40 }); break;
      case "+": case "=": write(scaleCamera(camera, center, 1.25)); break;
      case "-": write(scaleCamera(camera, center, 0.8)); break;
      case "0": write(scaleCamera(camera, center, 1 / camera.zoom)); break;
      case "f": fit(); break;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
  }, { signal });

  svg.addEventListener("focusin", e => {
    const target = e.target;
    if (!(target instanceof SVGGraphicsElement) || target === svg || !target.matches(":focus-visible")) return;
    const camera = read();
    const next = revealCamera(camera, svg.getBoundingClientRect(), target.getBoundingClientRect());
    if (next.x !== camera.x || next.y !== camera.y) write(next);
  }, { signal });

  svg.addEventListener("pointerdown", e => {
    if (e.button !== 0 || pointers.size >= 2 || !(e.target instanceof Element)) return;
    const point = local(e);
    pointers.set(e.pointerId, point);
    if (pointers.size === 1) {
      moved = false;
      start = point;
      const id = e.target.closest("[data-drag-id]")?.getAttribute("data-drag-id");
      move = id && !e.target.closest("[data-port-in],[data-port-out]") ? drag?.(id) : undefined;
    } else {
      move = undefined;
      moved = true;
    }
    e.target.setPointerCapture(e.pointerId);
  }, { signal });

  svg.addEventListener("pointermove", e => {
    const prev = pointers.get(e.pointerId);
    if (!prev || !start) return;
    const next = local(e);
    const camera = read();
    if (pointers.size === 2) {
      // The stationary finger anchors each individual pointer event of a pinch.
      const other = Array.from(pointers.values()).find(p => p !== prev)!;
      const distance = (p: Point) => Math.max(1, Math.hypot(p.x - other.x, p.y - other.y));
      const midpoint = { x: (prev.x + other.x) / 2, y: (prev.y + other.y) / 2 };
      const scaled = scaleCamera(camera, midpoint, distance(next) / distance(prev));
      write({ ...scaled, x: scaled.x + (next.x - prev.x) / 2, y: scaled.y + (next.y - prev.y) / 2 });
    } else {
      const dx = next.x - start.x, dy = next.y - start.y;
      if (!moved && Math.hypot(dx, dy) < 5) return;
      moved = true;
      if (move) move(dx / camera.zoom, dy / camera.zoom);
      else write({ ...camera, x: camera.x + next.x - prev.x, y: camera.y + next.y - prev.y });
    }
    pointers.set(e.pointerId, next);
  }, { signal });

  const release = (e: PointerEvent) => { pointers.delete(e.pointerId); };
  svg.addEventListener("pointerup", release, { signal });
  svg.addEventListener("pointercancel", release, { signal });
  svg.addEventListener("lostpointercapture", release, { signal });
  svg.addEventListener("click", e => {
    if (moved && e.detail) e.stopImmediatePropagation();
  }, { signal, capture: true });

  return { destroy: () => events.abort() };
}
