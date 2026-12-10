export interface FloatingPosition {
  x: number;
  y: number;
}

const STORAGE_KEY = 'truthlens_voice_fab_pos_v1';
export const FAB_SIZE = 56;
export const FAB_MARGIN = 20;
export const DRAG_THRESHOLD_PX = 6;

export function getDefaultFloatingPosition(viewportW: number, viewportH: number): FloatingPosition {
  return {
    x: Math.max(FAB_MARGIN, viewportW - FAB_SIZE - FAB_MARGIN),
    y: Math.max(FAB_MARGIN, viewportH - FAB_SIZE - FAB_MARGIN),
  };
}

export function clampFloatingPosition(
  pos: FloatingPosition,
  viewportW: number,
  viewportH: number,
): FloatingPosition {
  const maxX = Math.max(FAB_MARGIN, viewportW - FAB_SIZE - FAB_MARGIN);
  const maxY = Math.max(FAB_MARGIN, viewportH - FAB_SIZE - FAB_MARGIN);
  return {
    x: Math.min(Math.max(FAB_MARGIN, Math.round(pos.x)), maxX),
    y: Math.min(Math.max(FAB_MARGIN, Math.round(pos.y)), maxY),
  };
}

export function loadFloatingPosition(viewportW: number, viewportH: number): FloatingPosition {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (typeof parsed?.x === 'number' && typeof parsed?.y === 'number') {
        return clampFloatingPosition({ x: parsed.x, y: parsed.y }, viewportW, viewportH);
      }
    }
  } catch {
    // ignore storage errors
  }
  return getDefaultFloatingPosition(viewportW, viewportH);
}

export function saveFloatingPosition(pos: FloatingPosition): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ x: Math.round(pos.x), y: Math.round(pos.y) }));
  } catch {
    // ignore storage errors
  }
}
