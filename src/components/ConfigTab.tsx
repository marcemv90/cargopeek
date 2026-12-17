import type { ReactNode } from 'react';
import { describeHealthcheck } from '../lib/image';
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
  const health = describeHealthcheck(c.Healthcheck);
  // What only some images set is listed when it is set, so the rest are not a column of "None".
  const optional: [string, ReactNode][] = [];
  if (c.StopSignal) optional.push(['Stop signal', <code>{c.StopSignal}</code>]);
  if (health) optional.push(['Healthcheck', <span><code>{health.command}</code>{health.timing && <span className="muted"> ({health.timing})</span>}</span>]);
  if (c.Shell?.length) optional.push(['Shell', json(c.Shell)]);
  if (c.OnBuild?.length) optional.push(['ONBUILD', <div><span className="muted">Run when another image is built FROM this one:</span>{list(c.OnBuild)}</div>]);
  const rows: [string, ReactNode][] = [
    ['Entrypoint', json(c.Entrypoint)],
    ['Command', json(c.Cmd)],
    ['Working directory', <code>{c.WorkingDir || '/'}</code>],
    ['User', c.User ? <span><code>{c.User}</code>{c.User === '0' || c.User === 'root' ? <span className="muted"> (root)</span> : null}</span> : <span className="muted">root (not set)</span>],
    ...optional,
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
