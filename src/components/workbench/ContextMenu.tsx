'use client';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import './application-menu.css';

export type ContextMenuItem = { label: string; action: () => void; disabled?: boolean; shortcut?: string; danger?: boolean } | 'separator';

/**
 * A right-click menu at a point on the screen, like VS Code's: it opens toward the side with room, the arrow keys move
 * between items, Enter runs one, and Esc, Tab, a click elsewhere, the wheel or resizing the window closes it.
 * `onClose(true)` asks the owner to give focus back to where it was, ahead of running an item.
 */
export default function ContextMenu({ x, y, label, items, onClose }: {
  x: number;
  y: number;
  label: string;
  items: readonly ContextMenuItem[];
  onClose: (restoreFocus: boolean) => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  // Items left out by the caller can leave separators at the ends or side by side; drop those.
  const shown = items.filter((item, index) => item !== 'separator' || (index > 0 && items[index - 1] !== 'separator' && items.slice(index + 1).some(next => next !== 'separator')));
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useLayoutEffect(() => {
    const element = menu.current;
    if (!element) return;
    // Measured hidden at the window's top left, where the menu has its natural size, not one squeezed by the window edge.
    const { width, height } = element.getBoundingClientRect();
    const room = 4;
    setPosition({
      left: x + width > window.innerWidth - room ? Math.max(room, x - width) : x,
      top: y + height > window.innerHeight - room ? Math.max(room, y - height) : y,
    });
  }, [x, y]);
  // Focus the first item once the menu is placed: while it is still hidden for measuring, it cannot take focus. With every
  // item disabled the menu itself takes focus, so Esc and Tab still close it.
  const placed = position !== null;
  useLayoutEffect(() => { if (placed) (menu.current?.querySelector<HTMLButtonElement>('button:not(:disabled)') ?? menu.current)?.focus({ preventScroll: true }); }, [placed]);
  // Nothing to offer (the item it was for has gone): close instead of showing an empty box.
  const empty = !shown.some(item => item !== 'separator');
  useEffect(() => { if (empty) close.current(false); }, [empty]);
  useEffect(() => {
    const outside = (event: Event) => { if (!(event.target instanceof Node && menu.current?.contains(event.target))) close.current(false); };
    const dismiss = () => close.current(false);
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('wheel', outside, { capture: true, passive: true });
    window.addEventListener('resize', dismiss);
    window.addEventListener('blur', dismiss);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('wheel', outside, { capture: true });
      window.removeEventListener('resize', dismiss);
      window.removeEventListener('blur', dismiss);
    };
  }, []);
  if (empty) return null;
  return createPortal(<div ref={menu} className="context-menu application-menu-panel" role="menu" aria-label={label} tabIndex={-1}
    style={{ left: position?.left ?? 0, top: position?.top ?? 0, visibility: position ? 'visible' : 'hidden' }}
    onContextMenu={event => event.preventDefault()}
    // Focus moving elsewhere from the keyboard (a shortcut opening the command palette, say) closes the menu, as in VS Code.
    // Clicks are left to the pointerdown check, since some browsers do not focus a clicked button.
    onBlur={event => { if (event.relatedTarget instanceof Node && !event.currentTarget.contains(event.relatedTarget)) close.current(false); }}
    onKeyDown={event => {
      if (event.nativeEvent.isComposing) return;
      const buttons = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)'));
      const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); close.current(true); }
      else if (event.key === 'Tab') { event.preventDefault(); close.current(true); }
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        event.preventDefault();
        const next = event.key === 'Home' || (event.key === 'ArrowDown' && current < 0) ? 0
          : event.key === 'End' || (event.key === 'ArrowUp' && current < 0) ? buttons.length - 1
          : (current + (event.key === 'ArrowDown' ? 1 : buttons.length - 1)) % buttons.length;
        buttons[next]?.focus();
      }
    }}>
    {shown.map((item, index) => item === 'separator'
      ? <div key={`separator-${index}`} className="context-menu__separator" role="separator"/>
      : <button key={`${index}-${item.label}`} type="button" role="menuitem" tabIndex={-1} disabled={item.disabled} className={item.danger ? 'is-danger' : undefined}
        onClick={() => { close.current(true); item.action(); }}>
        <span className="application-menu-check" aria-hidden="true"/><span>{item.label}</span>{item.shortcut && <kbd>{item.shortcut}</kbd>}
      </button>)}
  </div>, document.body);
}
