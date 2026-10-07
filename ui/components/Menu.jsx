import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from './Icon.jsx';
import { placeFloating } from './floating.js';
import { dc, layerRoot } from '../theme/discord.js';

/**
 * One floating menu at a time for the whole app (context menus and dropdowns).
 * Items: { label, icon, onSelect, danger, disabled, hint, checked } | { separator: true } | { heading }.
 */
const MenuContext = createContext(null);
export const useMenu = () => useContext(MenuContext);

export function MenuProvider({ children }) {
  const [menu, setMenu] = useState(null);
  const open = useCallback((at, items, { label = 'Options', align = 'start', side = 'bottom', returnFocus } = {}) => {
    const rect = at?.getBoundingClientRect ? at.getBoundingClientRect() : at?.clientX !== undefined ? { left: at.clientX, right: at.clientX, top: at.clientY, bottom: at.clientY, width: 0, height: 0 } : at;
    setMenu({ rect, items: items.filter(Boolean), label, align, side, returnFocus: returnFocus || (at?.getBoundingClientRect ? at : document.activeElement), key: Date.now() });
  }, []);
  const close = useCallback(() => setMenu(null), []);
  return <MenuContext.Provider value={{ open, close, current: menu }}>
    {children}
    {menu && <FloatingMenu key={menu.key} menu={menu} close={close}/>}
  </MenuContext.Provider>;
}

/** Props for an element that opens a context menu on right-click or the context-menu key. */
export function useContextMenu(items, label) {
  const menu = useMenu();
  return {
    onContextMenu: event => { const list = typeof items === 'function' ? items() : items; if (!list?.length) return; event.preventDefault(); event.stopPropagation(); menu.open(event.type === 'contextmenu' && event.clientX ? event : event.currentTarget, list, { label, side: 'right' }); },
  };
}

function FloatingMenu({ menu, close }) {
  const ref = useRef(); const [style, setStyle] = useState({ left: -9999, top: -9999 });
  const actionable = menu.items.map((item, index) => ({ item, index })).filter(({ item }) => !item.separator && !item.heading && !item.disabled);
  const [focus, setFocus] = useState(-1);
  useEffect(() => {
    const size = ref.current.getBoundingClientRect();
    const placed = placeFloating(menu.rect, size, { side: menu.side, align: menu.align, offset: menu.rect.width ? 6 : 2 });
    setStyle({ left: placed.left, top: placed.top });
    ref.current.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const outside = event => { if (!ref.current?.contains(event.target)) close(); };
    const blur = () => close();
    document.addEventListener('pointerdown', outside, true); window.addEventListener('blur', blur); window.addEventListener('resize', blur);
    return () => { document.removeEventListener('pointerdown', outside, true); window.removeEventListener('blur', blur); window.removeEventListener('resize', blur); };
  }, []);
  function finish(focusBack = true) { close(); if (focusBack) menu.returnFocus?.focus?.(); }
  function choose(item) { if (!item || item.disabled) return; finish(!item.keepFocusAway); item.onSelect?.(); }
  function onKeyDown(event) {
    const position = actionable.findIndex(a => a.index === focus);
    if (event.key === 'Escape' || event.key === 'Tab') { event.preventDefault(); event.stopPropagation(); finish(); }
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); const next = (position + (event.key === 'ArrowDown' ? 1 : -1) + actionable.length) % actionable.length; setFocus(actionable[next < 0 ? actionable.length - 1 : next]?.index ?? -1); }
    else if (event.key === 'Home' || event.key === 'End') { event.preventDefault(); setFocus((event.key === 'Home' ? actionable[0] : actionable.at(-1))?.index ?? -1); }
    else if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); choose(menu.items[focus]); }
  }
  return createPortal(<div ref={ref} role="menu" aria-label={menu.label} tabIndex={-1} className={dc('menu') + ' deylan-context-menu'} data-deylan-region="context-menu" style={style} onKeyDown={onKeyDown} onContextMenu={e => e.preventDefault()}>
    <div className={dc('menuScroller') + ' deylan-menu-scroller'}>
      {menu.items.map((item, index) => item.separator ? <div key={index} className={dc('menuSeparator') + ' deylan-menu-separator'} role="separator"/>
        : item.heading ? <div key={index} className={dc('menuGroupLabel') + ' deylan-menu-label'}>{item.heading}</div>
        : <button key={index} type="button" role={item.checked !== undefined ? 'menuitemcheckbox' : 'menuitem'} aria-checked={item.checked} aria-disabled={Boolean(item.disabled)} tabIndex={-1}
            className={dc('menuItem', item.danger ? 'menuColorDanger' : 'menuColorDefault', focus === index && 'menuFocused', item.disabled && 'menuDisabled') + ' deylan-menu-item ' + (item.danger ? 'danger ' : '') + (focus === index ? 'focused' : '')}
            onMouseEnter={() => setFocus(item.disabled ? -1 : index)} onMouseLeave={() => setFocus(-1)} onClick={() => choose(item)}>
            <span className={dc('menuLabel') + ' menu-label'}>{item.label}</span>{item.hint && <span className="hint">{item.hint}</span>}
            {(item.checked !== undefined ? item.checked : item.icon) && <span className={dc('menuIconContainer') + ' menu-icon'}><Icon name={item.checked !== undefined ? 'check' : item.icon} size={16} className={dc('menuIcon')}/></span>}
          </button>)}
    </div>
  </div>, layerRoot());
}
