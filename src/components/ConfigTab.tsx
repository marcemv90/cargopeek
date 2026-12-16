import { Fragment } from 'react';
import type { ReactNode } from 'react';
import type { ImageConfig } from '../lib/image';

const list = (items?: string[]): ReactNode =>
  items?.length ? <ul>{items.map((item, i) => <li key={i} className="mono">{item}</li>)}</ul> : '-';

export function ConfigTab({ config }: { config: ImageConfig }) {
  const c = config.config || {};
  const rows: [string, ReactNode][] = [
    ['Entrypoint', <code>{c.Entrypoint ? JSON.stringify(c.Entrypoint) : '-'}</code>],
    ['Command', <code>{c.Cmd ? JSON.stringify(c.Cmd) : '-'}</code>],
    ['Working directory', c.WorkingDir || '/'],
    ['User', c.User || 'root (not set)'],
    ['Exposed ports', list(Object.keys(c.ExposedPorts || {}))],
    ['Volumes', list(Object.keys(c.Volumes || {}))],
    ['Environment', list(c.Env)],
    ['Labels', list(Object.entries(c.Labels || {}).map(([k, v]) => `${k}=${v}`))],
  ];
  return (
    <dl>
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </Fragment>
      ))}
    </dl>
  );
}
