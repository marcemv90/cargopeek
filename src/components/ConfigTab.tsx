import type { ReactNode } from 'react';
import type { ImageConfig } from '../lib/image';

const list = (items?: string[]): ReactNode =>
  items?.length ? <ul>{items.map((item, i) => <li key={i} className="mono">{item}</li>)}</ul> : <span className="muted">None</span>;

const json = (value?: string[] | null): ReactNode => (value ? <code>{JSON.stringify(value)}</code> : <span className="muted">Not set</span>);

export function ConfigTab({ config }: { config: ImageConfig }) {
  const c = config.config || {};
  const rows: [string, ReactNode][] = [
    ['Entrypoint', json(c.Entrypoint)],
    ['Command', json(c.Cmd)],
    ['Working directory', <code>{c.WorkingDir || '/'}</code>],
    ['User', c.User ? <code>{c.User}</code> : <span className="muted">root (not set)</span>],
    ['Exposed ports', list(Object.keys(c.ExposedPorts || {}))],
    ['Volumes', list(Object.keys(c.Volumes || {}))],
    ['Environment', list(c.Env)],
    ['Labels', list(Object.entries(c.Labels || {}).map(([k, v]) => `${k}=${v}`))],
  ];
  return (
    <div className="box">
      <dl>
        {rows.map(([name, value]) => (
          <div key={name} className="config-row">
            <dt>{name}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
