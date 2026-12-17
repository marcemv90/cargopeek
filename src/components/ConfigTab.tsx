import type { ReactNode } from 'react';
import type { ImageConfig } from '../lib/image';
import { plural } from '../lib/plural';

const list = (items?: string[]): ReactNode =>
  items?.length ? <ul>{items.map((item, i) => <li key={i} className="mono">{item}</li>)}</ul> : <span className="muted">None</span>;

const json = (value?: string[] | null): ReactNode => (value ? <code>{JSON.stringify(value)}</code> : <span className="muted">Not set</span>);

// `onEnvironment` opens the Environment tab: the variables are shown there, with
// the step that set each one, and not repeated here.
export function ConfigTab({ config, onEnvironment }: { config: ImageConfig; onEnvironment: () => void }) {
  const c = config.config || {};
  const variables = c.Env?.length ?? 0;
  const rows: [string, ReactNode][] = [
    ['Entrypoint', json(c.Entrypoint)],
    ['Command', json(c.Cmd)],
    ['Working directory', <code>{c.WorkingDir || '/'}</code>],
    ['User', c.User ? <span><code>{c.User}</code>{c.User === '0' || c.User === 'root' ? <span className="muted"> (root)</span> : null}</span> : <span className="muted">root (not set)</span>],
    ['Exposed ports', list(Object.keys(c.ExposedPorts || {}))],
    ['Volumes', list(Object.keys(c.Volumes || {}))],
    ['Environment', variables
      ? <span>{plural(variables, 'variable', 'variables')}. <button type="button" className="btn-link" onClick={onEnvironment}>See them in the Environment tab</button></span>
      : <span className="muted">None</span>],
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
