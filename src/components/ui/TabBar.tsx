// The row of tabs of a page. It never scrolls and never wraps: it measures what it
// has and picks the richest form that fits on one row.
//
//   full     every tab with its icon, its name and its counter
//   compact  the tab in view keeps its name; the others show their icon and their
//            counter, and say their name as a tooltip and to a screen reader
//   menu     one button that shows the tab in view and opens the list of all of them
//
// The widths come from two hidden copies of the row (one in each of the first two
// forms), so a counter that grows or a window that is resized picks the form again.
import { useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { SelectMenu } from './SelectMenu';

export interface TabItem {
  id: string;
  label: string;
  icon: ReactNode;
  // The number next to the name, already formatted. Left out until it is known.
  count?: string;
  // What the number counts, as a tooltip: "7 variables", "3 differences".
  countTitle?: string;
}

export type TabMode = 'full' | 'compact' | 'menu';

// The form that fits `available` pixels, given the width each of the first two
// forms needs.
export function tabMode(available: number, full: number, compact: number): TabMode {
  if (full <= available) return 'full';
  return compact <= available ? 'compact' : 'menu';
}

interface Props {
  tabs: readonly TabItem[];
  value: string;
  onChange: (id: string) => void;
  ariaLabel: string;
}

function Content({ tab, named }: { tab: TabItem; named: boolean }) {
  return (
    <span className="tab-inner">
      {tab.icon}
      <span className={named ? undefined : 'sr-only'}>{tab.label}</span>
      {tab.count !== undefined && <span className="counter" title={tab.countTitle}>{tab.count}</span>}
    </span>
  );
}

export function TabBar({ tabs, value, onChange, ariaLabel }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const fullRuler = useRef<HTMLDivElement>(null);
  const compactRuler = useRef<HTMLDivElement>(null);
  const [mode, setMode] = useState<TabMode>('full');

  useLayoutEffect(() => {
    const measure = () => {
      if (host.current && fullRuler.current && compactRuler.current) {
        setMode(tabMode(host.current.clientWidth, fullRuler.current.offsetWidth, compactRuler.current.offsetWidth));
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const element of [host.current, fullRuler.current, compactRuler.current]) if (element) observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Arrow keys, Home and End move the focus along the row, as in any set of tabs; Enter or
  // Space opens the one in focus. Opening on arrival would put every tab it passes into the
  // browser history.
  const move = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
    const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (at < 0) return;
    e.preventDefault();
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length - 1 : (at + (e.key === 'ArrowRight' ? 1 : -1) + buttons.length) % buttons.length;
    buttons[to].focus();
  };

  // The tab in view always has room for its name, so the compact copy is measured
  // with the longest one.
  const longest = tabs.reduce((best, tab) => (tab.label.length > best.length ? tab.label : best), '');

  return (
    <div className={`tabbar is-${mode}`} ref={host}>
      {mode === 'menu' ? (
        <SelectMenu
          ariaLabel={ariaLabel}
          value={value}
          onChange={onChange}
          options={tabs.map((tab) => {
            const row = (
              <span className="tab-option">
                {tab.icon}
                <span>{tab.label}</span>
                {tab.count !== undefined && <span className="counter" title={tab.countTitle}>{tab.count}</span>}
              </span>
            );
            return { value: tab.id, label: row, buttonLabel: row };
          })}
        />
      ) : (
        <div className={`tabs${mode === 'compact' ? ' is-compact' : ''}`} role="tablist" aria-label={ariaLabel} onKeyDown={move}>
          {tabs.map((tab) => {
            const selected = tab.id === value;
            return (
              <button
                key={tab.id}
                role="tab"
                id={`tab-${tab.id}`}
                aria-selected={selected}
                aria-controls={`panel-${tab.id}`}
                tabIndex={selected ? 0 : -1}
                className="tab"
                title={mode === 'compact' && !selected ? tab.label : undefined}
                onClick={() => onChange(tab.id)}
              >
                <Content tab={tab} named={mode === 'full' || selected} />
              </button>
            );
          })}
        </div>
      )}
      {/* Hidden copies, only to learn how wide each form is. */}
      <div className="tabs-ruler" aria-hidden="true" inert>
        <div className="tabs" ref={fullRuler}>
          {tabs.map((tab) => <span key={tab.id} className="tab"><Content tab={tab} named /></span>)}
        </div>
        <div className="tabs is-compact" ref={compactRuler}>
          {tabs.map((tab) => <span key={tab.id} className="tab"><Content tab={tab} named={false} /></span>)}
          <span className="tab"><span className="tab-inner"><span>{longest}</span></span></span>
        </div>
      </div>
    </div>
  );
}
