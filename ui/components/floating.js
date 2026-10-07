import { useLayoutEffect, useState } from 'react';

const MARGIN = 8;
/**
 * Places a floating element next to an anchor rectangle, flipping to the other
 * side when it would leave the window and clamping to the viewport.
 */
export function placeFloating(anchor, size, { side = 'bottom', align = 'start', offset = 8 } = {}) {
  const vw = window.innerWidth; const vh = window.innerHeight;
  let chosen = side;
  if (side === 'bottom' && anchor.bottom + offset + size.height > vh - MARGIN && anchor.top - offset - size.height >= MARGIN) chosen = 'top';
  else if (side === 'top' && anchor.top - offset - size.height < MARGIN && anchor.bottom + offset + size.height <= vh - MARGIN) chosen = 'bottom';
  else if (side === 'right' && anchor.right + offset + size.width > vw - MARGIN) chosen = 'left';
  else if (side === 'left' && anchor.left - offset - size.width < MARGIN) chosen = 'right';
  let left; let top;
  if (chosen === 'bottom' || chosen === 'top') {
    top = chosen === 'bottom' ? anchor.bottom + offset : anchor.top - offset - size.height;
    left = align === 'center' ? anchor.left + anchor.width / 2 - size.width / 2 : align === 'end' ? anchor.right - size.width : anchor.left;
  } else {
    left = chosen === 'right' ? anchor.right + offset : anchor.left - offset - size.width;
    top = align === 'center' ? anchor.top + anchor.height / 2 - size.height / 2 : align === 'end' ? anchor.bottom - size.height : anchor.top;
  }
  left = Math.max(MARGIN, Math.min(left, vw - size.width - MARGIN));
  top = Math.max(MARGIN, Math.min(top, vh - size.height - MARGIN));
  return { left, top, side: chosen };
}

/** Measures `floating` after render and positions it against `anchor` (an element or a rect). */
export function useFloating(open, anchor, floating, options) {
  const [style, setStyle] = useState({ left: -9999, top: -9999 });
  useLayoutEffect(() => {
    if (!open || !floating.current) return;
    const rect = typeof anchor === 'function' ? anchor() : anchor?.current?.getBoundingClientRect?.() || anchor;
    if (!rect) return;
    const size = floating.current.getBoundingClientRect();
    const placed = placeFloating(rect, size, options);
    setStyle({ left: placed.left, top: placed.top });
  }, [open, options?.side, options?.align, options?.key]);
  return style;
}
