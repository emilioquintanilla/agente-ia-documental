import {
  computeFloatingPosition,
  isScrollEventInsideElement,
  type FloatingPlacement,
} from "@/shared/components/FloatingPortal/floatingPosition.ts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PropsWithChildren,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

interface FloatingPortalProps {
  open: boolean;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  placement?: FloatingPlacement;
  offset?: number;
  className?: string;
  role?: "menu" | "dialog" | "region" | "listbox";
  id?: string;
  ariaLabel?: string;
  zIndexLayer?: "dropdown" | "popover";
  restoreFocusOnClose?: boolean;
}

export function FloatingPortal({
  open,
  anchorRef,
  onClose,
  placement = "bottom-end",
  offset = 6,
  className = "",
  role = "menu",
  id,
  ariaLabel,
  zIndexLayer = "dropdown",
  restoreFocusOnClose = true,
  children,
}: PropsWithChildren<FloatingPortalProps>) {
  const portalRef = useRef<HTMLDivElement>(null);
  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    maxHeight: number;
    ready: boolean;
  }>({ top: -9999, left: -9999, maxHeight: 480, ready: false });

  const closeAndRestore = useCallback(
    (shouldFocusAnchor = false) => {
      onClose();
      if (shouldFocusAnchor && restoreFocusOnClose) {
        requestAnimationFrame(() => {
          anchorRef.current?.focus();
        });
      }
    },
    [anchorRef, onClose, restoreFocusOnClose],
  );

  const reposition = useCallback(() => {
    const anchorEl = anchorRef.current;
    const menuEl = portalRef.current;
    if (!anchorEl || !menuEl) return;
    const anchorRect = anchorEl.getBoundingClientRect();
    const menuRect = menuEl.getBoundingClientRect();
    const next = computeFloatingPosition({
      anchor: anchorRect,
      menuWidth: menuRect.width || 240,
      menuHeight: menuRect.height || 200,
      viewportWidth: window.innerWidth,
      viewportHeight: window.innerHeight,
      placement,
      offset,
    });
    setCoords({
      top: next.top,
      left: next.left,
      maxHeight: next.maxHeight,
      ready: true,
    });
  }, [anchorRef, offset, placement]);

  useLayoutEffect(() => {
    if (!open) return;
    reposition();
    const frame = requestAnimationFrame(reposition);
    return () => cancelAnimationFrame(frame);
  }, [open, reposition]);

  useEffect(() => {
    if (!open) return;

    function handleMouseDown(event: MouseEvent) {
      const target = event.target as Node | null;
      if (!target) return;
      if (portalRef.current?.contains(target)) return;
      if (anchorRef.current?.contains(target)) return;
      closeAndRestore(false);
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        closeAndRestore(true);
      }
    }

    function handleScroll(event: Event) {
      // Never close when scrolling inside the floating menu/popover itself
      if (isScrollEventInsideElement(event.target, portalRef.current)) {
        return;
      }
      closeAndRestore(false);
    }

    function handleResize() {
      reposition();
    }

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);

    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [open, anchorRef, closeAndRestore, reposition]);

  if (!open || typeof document === "undefined") return null;

  const style: CSSProperties = {
    position: "fixed",
    top: `${coords.top}px`,
    left: `${coords.left}px`,
    maxHeight: `${coords.maxHeight}px`,
    zIndex:
      zIndexLayer === "popover"
        ? "var(--z-popover, 1100)"
        : "var(--z-dropdown, 1000)",
    visibility: coords.ready ? "visible" : "hidden",
  };

  return createPortal(
    <div
      ref={portalRef}
      id={id}
      role={role}
      aria-label={ariaLabel}
      className={`floating-portal-surface ${className}`.trim()}
      style={style}
    >
      {children}
    </div>,
    document.body,
  );
}
