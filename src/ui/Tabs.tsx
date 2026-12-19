import { useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

/** One local panel. IDs must be unique and nonempty; labels are plain text. */
export interface TabItem {
  readonly id: string;
  readonly label: string;
  readonly content: ReactNode;
  readonly disabled?: boolean;
}

/**
 * Horizontal tabs. `value` controls selection; omit it for local state, initially
 * `defaultValue` or the first enabled tab. An unavailable ID falls back to the
 * first enabled tab. `onChange` runs only on user selection, not on fallback.
 */
export interface TabsProps {
  readonly label: string;
  readonly items: readonly TabItem[];
  readonly value?: string;
  readonly defaultValue?: string;
  readonly onChange?: (id: string) => void;
  readonly className?: string;
}

/**
 * WAI-ARIA tabs with manual activation: Left/Right/Home/End move focus, and
 * Enter/Space/click select. Disabled tabs are skipped. Panels stay mounted;
 * hidden panels leave the accessibility and tab order. Each instance has
 * unique DOM IDs, and a selected panel is keyboard focusable.
 */
export function Tabs({ label, items, value, defaultValue, onChange, className = '' }: TabsProps) {
  const instance = useId();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const [localValue, setLocalValue] = useState(defaultValue);
  const [focusedId, setFocusedId] = useState<string>();
  const enabled = items.filter((item) => !item.disabled);
  const requested = value ?? localValue;
  const selected = enabled.find((item) => item.id === requested)?.id ?? enabled[0]?.id;
  const focusable = enabled.some((item) => item.id === focusedId) ? focusedId : selected;

  if (new Set(items.map((item) => item.id)).size !== items.length || items.some((item) => !item.id)) {
    throw new TypeError('Tab IDs must be unique and nonempty.');
  }

  function select(id: string) {
    setFocusedId(id);
    buttons.current.get(id)?.focus();
    if (id !== selected) {
      if (value === undefined) setLocalValue(id);
      onChange?.(id);
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, id: string) {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const index = enabled.findIndex((item) => item.id === id);
    let target: TabItem | undefined;
    switch (event.key) {
      case 'ArrowLeft': target = enabled[(index + enabled.length - 1) % enabled.length]; break;
      case 'ArrowRight': target = enabled[(index + 1) % enabled.length]; break;
      case 'Home': target = enabled[0]; break;
      case 'End': target = enabled[enabled.length - 1]; break;
      case 'Enter':
      case ' ':
        event.preventDefault();
        select(id);
        return;
      default: return;
    }
    if (target) {
      event.preventDefault();
      setFocusedId(target.id);
      buttons.current.get(target.id)?.focus();
    }
  }

  return (
    <div className={`ui-kit ui-tabs ${className}`}>
      {items.length > 0 && (
        <div className="ui-tablist" role="tablist" aria-label={label} aria-orientation="horizontal"
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setFocusedId(undefined);
          }}>
          {items.map((item, index) => (
            <button key={item.id} ref={(button) => {
              if (button) buttons.current.set(item.id, button);
              else buttons.current.delete(item.id);
            }} type="button" className="ui-tab" role="tab" id={`${instance}-tab-${index}`}
              aria-controls={`${instance}-panel-${index}`} aria-selected={item.id === selected}
              tabIndex={item.id === focusable ? 0 : -1} disabled={item.disabled}
              onFocus={() => setFocusedId(item.id)} onClick={() => select(item.id)}
              onKeyDown={(event) => onKeyDown(event, item.id)}>{item.label}</button>
          ))}
        </div>
      )}
      {items.map((item, index) => (
        <div key={item.id} role="tabpanel" className="ui-tabpanel" id={`${instance}-panel-${index}`}
          aria-labelledby={`${instance}-tab-${index}`} hidden={item.id !== selected} tabIndex={0}>
          {item.content}
        </div>
      ))}
      {enabled.length === 0 && <p className="ui-muted">No tabs available.</p>}
    </div>
  );
}
