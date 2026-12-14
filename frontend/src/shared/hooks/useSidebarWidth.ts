import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

export const SIDEBAR_MIN_WIDTH = 220;
export const SIDEBAR_MAX_WIDTH = 420;
export const SIDEBAR_DEFAULT_WIDTH = 268;
export const SIDEBAR_KEYBOARD_STEP = 16;
export const SIDEBAR_WIDTH_STORAGE_KEY = "krondocs.sidebar.width.v1";

export function clampSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return SIDEBAR_DEFAULT_WIDTH;
  return Math.round(
    Math.min(SIDEBAR_MAX_WIDTH, Math.max(SIDEBAR_MIN_WIDTH, value)),
  );
}

export function readSidebarWidth(
  storage: Pick<Storage, "getItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): number {
  if (!storage) return SIDEBAR_DEFAULT_WIDTH;
  try {
    const raw = storage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return SIDEBAR_DEFAULT_WIDTH;
    const parsed = Number.parseFloat(raw);
    return clampSidebarWidth(parsed);
  } catch {
    return SIDEBAR_DEFAULT_WIDTH;
  }
}

export function writeSidebarWidth(
  width: number,
  storage: Pick<Storage, "setItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): void {
  if (!storage) return;
  try {
    storage.setItem(
      SIDEBAR_WIDTH_STORAGE_KEY,
      String(clampSidebarWidth(width)),
    );
  } catch {
    // Ignore storage quota or privacy-mode errors safely.
  }
}

export interface SidebarResizeControls {
  width: number;
  isResizing: boolean;
  resizable: boolean;
  startResize: (event: ReactPointerEvent<HTMLDivElement>) => void;
  resetWidth: () => void;
  handleResizeKeyDown: (event: ReactKeyboardEvent<HTMLDivElement>) => void;
}

export const SidebarResizeContext = createContext<SidebarResizeControls | null>(
  null,
);

export function useSidebarResize(): SidebarResizeControls | null {
  return useContext(SidebarResizeContext);
}

export function useSidebarWidth(enabled: boolean): SidebarResizeControls {
  const [width, setWidthState] = useState<number>(() => readSidebarWidth());
  const [isResizing, setIsResizing] = useState(false);
  const widthRef = useRef(width);
  widthRef.current = width;
  const cleanupRef = useRef<(() => void) | null>(null);

  const commitWidth = useCallback((next: number) => {
    const clamped = clampSidebarWidth(next);
    widthRef.current = clamped;
    setWidthState(clamped);
    writeSidebarWidth(clamped);
  }, []);

  const resetWidth = useCallback(() => {
    commitWidth(SIDEBAR_DEFAULT_WIDTH);
  }, [commitWidth]);

  const stopActiveDrag = useCallback(() => {
    if (cleanupRef.current) {
      cleanupRef.current();
      cleanupRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) {
      stopActiveDrag();
    }
  }, [enabled, stopActiveDrag]);

  useEffect(() => stopActiveDrag, [stopActiveDrag]);

  const startResize = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!enabled || event.button !== 0) return;
      event.preventDefault();
      stopActiveDrag();

      const startX = event.clientX;
      const startWidth = widthRef.current;
      const previousUserSelect = document.body.style.userSelect;
      const previousCursor = document.body.style.cursor;

      document.body.style.userSelect = "none";
      document.body.style.cursor = "col-resize";
      setIsResizing(true);

      const handlePointerMove = (moveEvent: PointerEvent) => {
        const delta = moveEvent.clientX - startX;
        const next = clampSidebarWidth(startWidth + delta);
        widthRef.current = next;
        setWidthState(next);
      };

      const finishResize = () => {
        document.body.style.userSelect = previousUserSelect;
        document.body.style.cursor = previousCursor;
        setIsResizing(false);
        writeSidebarWidth(widthRef.current);
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", finishResize);
        window.removeEventListener("pointercancel", finishResize);
        window.removeEventListener("blur", finishResize);
        cleanupRef.current = null;
      };

      cleanupRef.current = finishResize;
      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", finishResize);
      window.addEventListener("pointercancel", finishResize);
      window.addEventListener("blur", finishResize);
    },
    [enabled, stopActiveDrag],
  );

  const handleResizeKeyDown = useCallback(
    (event: ReactKeyboardEvent<HTMLDivElement>) => {
      if (!enabled) return;
      if (event.key === "ArrowRight") {
        event.preventDefault();
        commitWidth(widthRef.current + SIDEBAR_KEYBOARD_STEP);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        commitWidth(widthRef.current - SIDEBAR_KEYBOARD_STEP);
      } else if (event.key === "Home") {
        event.preventDefault();
        commitWidth(SIDEBAR_MIN_WIDTH);
      } else if (event.key === "End") {
        event.preventDefault();
        commitWidth(SIDEBAR_MAX_WIDTH);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        resetWidth();
      }
    },
    [commitWidth, enabled, resetWidth],
  );

  return {
    width,
    isResizing,
    resizable: enabled,
    startResize,
    resetWidth,
    handleResizeKeyDown,
  };
}
