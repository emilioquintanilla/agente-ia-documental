export type FloatingPlacement =
  | "bottom-start"
  | "bottom-end"
  | "top-start"
  | "top-end"
  | "right-start"
  | "right-end";

export interface RectLike {
  top: number;
  left: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
}

export interface ComputedFloatingCoords {
  top: number;
  left: number;
  maxHeight: number;
  resolvedPlacement: FloatingPlacement;
}

const VIEWPORT_PADDING = 8;

export function computeFloatingPosition({
  anchor,
  menuWidth,
  menuHeight,
  viewportWidth,
  viewportHeight,
  placement = "bottom-end",
  offset = 6,
}: {
  anchor: RectLike;
  menuWidth: number;
  menuHeight: number;
  viewportWidth: number;
  viewportHeight: number;
  placement?: FloatingPlacement;
  offset?: number;
}): ComputedFloatingCoords {
  const safeWidth = Math.min(
    menuWidth,
    Math.max(160, viewportWidth - VIEWPORT_PADDING * 2),
  );
  const safeHeight = Math.max(0, menuHeight);

  let resolvedPlacement = placement;
  let top: number;
  let left: number;

  if (placement === "right-start" || placement === "right-end") {
    left = anchor.right + offset;
    if (left + safeWidth > viewportWidth - VIEWPORT_PADDING) {
      left = Math.max(VIEWPORT_PADDING, anchor.left - safeWidth - offset);
    }
    if (placement === "right-end") {
      top = anchor.bottom - safeHeight;
    } else {
      top = anchor.top;
    }
    if (top + safeHeight > viewportHeight - VIEWPORT_PADDING) {
      top = Math.max(
        VIEWPORT_PADDING,
        viewportHeight - VIEWPORT_PADDING - safeHeight,
      );
    }
    if (top < VIEWPORT_PADDING) {
      top = VIEWPORT_PADDING;
    }
  } else {
    const prefersTop = placement.startsWith("top");
    const alignsEnd = placement.endsWith("end");

    const spaceBelow =
      viewportHeight - anchor.bottom - VIEWPORT_PADDING - offset;
    const spaceAbove = anchor.top - VIEWPORT_PADDING - offset;

    let placeTop = prefersTop;
    if (!prefersTop && safeHeight > spaceBelow && spaceAbove > spaceBelow) {
      placeTop = true;
    } else if (
      prefersTop &&
      safeHeight > spaceAbove &&
      spaceBelow > spaceAbove
    ) {
      placeTop = false;
    }

    resolvedPlacement =
      `${placeTop ? "top" : "bottom"}-${alignsEnd ? "end" : "start"}` as FloatingPlacement;
    top = placeTop
      ? Math.max(VIEWPORT_PADDING, anchor.top - safeHeight - offset)
      : anchor.bottom + offset;

    if (!placeTop && top + safeHeight > viewportHeight - VIEWPORT_PADDING) {
      top = Math.max(
        VIEWPORT_PADDING,
        viewportHeight - VIEWPORT_PADDING - safeHeight,
      );
    }

    left = alignsEnd ? anchor.right - safeWidth : anchor.left;
    if (left + safeWidth > viewportWidth - VIEWPORT_PADDING) {
      left = viewportWidth - VIEWPORT_PADDING - safeWidth;
    }
    if (left < VIEWPORT_PADDING) {
      left = VIEWPORT_PADDING;
    }
  }

  const maxHeight = Math.max(140, viewportHeight - VIEWPORT_PADDING * 2);
  return {
    top: Math.round(top),
    left: Math.round(left),
    maxHeight: Math.round(maxHeight),
    resolvedPlacement,
  };
}

export function isScrollEventInsideElement(
  eventTarget: EventTarget | null,
  container: Pick<HTMLElement, "contains"> | null,
): boolean {
  if (!container || !eventTarget) return false;
  if ((eventTarget as unknown) === container) return true;
  if (typeof Node !== "undefined" && !(eventTarget instanceof Node)) {
    return false;
  }
  return container.contains(eventTarget as Node);
}
