import { CheckIcon, TriangleDownIcon } from '@primer/octicons-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export interface MenuOption {
  value: string;
  // Row content in the open menu.
  label: ReactNode;
  // Content of the closed button. Defaults to label.
  buttonLabel?: ReactNode;
  // Text matched by the filter box. Defaults to value.
  search?: string;
}

interface Props {
  value: string;
  options: MenuOption[];
  onChange: (value: string) => void;
  ariaLabel: string;
  // Shows a filter box. Worth it from about eight options.
  searchable?: boolean;
  align?: 'left' | 'right';
  // Closed button with only an icon, for toolbars.
  icon?: ReactNode;
  className?: string;
}

// A listbox dropdown. Keyboard: arrows move, Enter picks, Escape closes.
export function SelectMenu({ value, options, onChange, ariaLabel, searchable, align = 'left', icon, className = '' }: Props) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return needle ? options.filter((o) => (o.search ?? o.value).toLowerCase().includes(needle)) : options;
  }, [options, query]);
  const selected = options.find((o) => o.value === value);

  const show = () => {
    setQuery('');
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = (refocus: boolean) => {
    setOpen(false);
    if (refocus) button.current?.focus();
  };
  const pick = (option: MenuOption | undefined) => {
    if (!option) return;
    onChange(option.value);
    close(true);
  };

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener('pointerdown', away);
    return () => document.removeEventListener('pointerdown', away);
  }, [open]);

  // Moves focus into the menu so the keyboard works right away.
  useEffect(() => {
    if (open) root.current?.querySelector<HTMLElement>('[data-menu-focus]')?.focus();
  }, [open]);

  useEffect(() => {
    if (open) document.getElementById(`${id}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, active, id]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') setActive((a) => Math.min(shown.length - 1, a + 1));
    else if (e.key === 'ArrowUp') setActive((a) => Math.max(0, a - 1));
    else if (e.key === 'Home') setActive(0);
    else if (e.key === 'End') setActive(shown.length - 1);
    else if (e.key === 'Enter') pick(shown[active]);
    else if (e.key === 'Escape') close(true);
    else if (e.key === 'Tab') setOpen(false);
    else return;
    if (e.key !== 'Tab') e.preventDefault();
  };

  const focusProps = { 'data-menu-focus': true, onKeyDown, 'aria-activedescendant': shown.length ? `${id}-${active}` : undefined };

  return (
    <div className={`menu ${className}`} ref={root}>
      <button
        ref={button}
        type="button"
        className={icon ? 'btn btn-icon' : 'btn menu-button'}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        onClick={() => (open ? close(false) : show())}
      >
        {icon ?? (
          <>
            <span className="menu-button-label">{selected ? (selected.buttonLabel ?? selected.label) : ''}</span>
            <TriangleDownIcon />
          </>
        )}
      </button>
      {open && (
        <div className={`menu-panel menu-${align}`}>
          {searchable && (
            <div className="menu-filter">
              <input
                className="input"
                type="search"
                placeholder="Filter"
                aria-label={`Filter ${ariaLabel.toLowerCase()}`}
                role="combobox"
                aria-expanded
                aria-controls={`${id}-list`}
                value={query}
                onChange={(e) => { setQuery(e.target.value); setActive(0); }}
                {...focusProps}
              />
            </div>
          )}
          <ul id={`${id}-list`} role="listbox" aria-label={ariaLabel} tabIndex={searchable ? -1 : 0} {...(searchable ? {} : focusProps)}>
            {shown.map((option, i) => (
              <li
                key={option.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={option.value === value}
                className={`menu-item${i === active ? ' is-active' : ''}`}
                onMouseMove={() => setActive(i)}
                onClick={() => pick(option)}
              >
                <span className="menu-check">{option.value === value && <CheckIcon size={16} />}</span>
                <span className="menu-item-body">{option.label}</span>
              </li>
            ))}
            {!shown.length && <li className="menu-empty">Nothing matches</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
