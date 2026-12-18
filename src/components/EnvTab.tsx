// "Environment" tab: the variables an image sets, which step set each one, and
// how they changed along the build. It reads the image config and history only,
// so no layer is downloaded.
import { ChevronRightIcon, KeyIcon, SearchIcon } from '@primer/octicons-react';
import { useMemo, useState } from 'react';
import { envAt, listDelta } from '../lib/env';
import type { EnvEvent, EnvVar } from '../lib/env';
import type { Finding } from '../lib/secrets';
import { CopyButton } from './ui/CopyButton';
import { CONCEALED, RevealButton } from './ui/RevealButton';
import { SelectMenu } from './ui/SelectMenu';
import type { MenuOption } from './ui/SelectMenu';

interface Props {
  vars: EnvVar[];
  // What the Secrets tab found in the environment: it is the one verdict on what is a secret.
  secrets: readonly Finding[];
}

const END = 'end';

export function EnvTab({ vars, secrets }: Props) {
  const [query, setQuery] = useState('');
  // A step number as text, or END for the finished image.
  const [at, setAt] = useState(END);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // Variables whose value the user chose to see.
  const [revealed, setRevealed] = useState<ReadonlySet<string>>(new Set());

  // The steps that set something. Nothing else changes the environment.
  const stops = useMemo(() => {
    const seen = new Map<number, EnvEvent>();
    for (const variable of vars) for (const e of variable.events) if (e.step !== null && !seen.has(e.step)) seen.set(e.step, e);
    return [...seen.values()].sort((a, b) => a.step! - b.step!);
  }, [vars]);

  const options = useMemo<MenuOption[]>(() => [
    { value: END, label: <span className="pick">End of the build <span className="size">the image default</span></span>, buttonLabel: 'End of the build', search: 'end final default' },
    ...stops.map((e) => ({
      value: String(e.step),
      label: <span className="pick"><span className="badge">{e.step}</span><span className="op op-meta">{e.op}</span><code>{e.args}</code></span>,
      buttonLabel: <span className="pick"><span className="badge">{e.step}</span><span className="op op-meta">{e.op}</span></span>,
      search: `${e.step} ${e.args}`,
    })),
  ], [stops]);

  const step = at === END ? null : Number(at);
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const byName = new Map(vars.map((v) => [v.name, v]));
    return envAt(vars, step)
      .filter((r) => !needle || r.name.toLowerCase().includes(needle) || r.value.toLowerCase().includes(needle))
      .map((r) => ({ ...r, variable: byName.get(r.name)! }));
  }, [vars, step, query]);

  // A value is flagged when the Secrets tab reports the step that set it.
  const flagged = useMemo(() => new Set(secrets.filter((f) => f.source === 'env' && f.name !== null).map((f) => `${f.name}|${f.step ?? ''}`)), [secrets]);

  const toggle = (name: string) => {
    const next = new Set(open);
    if (!next.delete(name)) next.add(name);
    setOpen(next);
  };

  const reveal = (name: string) => {
    const next = new Set(revealed);
    if (!next.delete(name)) next.add(name);
    setRevealed(next);
  };

  if (!vars.length) return <div className="box"><p className="empty">This image sets no environment variables.</p></div>;

  const changed = vars.filter((v) => v.events.length > 1).length;
  return (
    <div>
      <div className="toolbar">
        <span className="toolbar-label">As of</span>
        <SelectMenu ariaLabel="Step" value={at} options={options} searchable={stops.length > 8} onChange={setAt} />
        <div className="input-wrap">
          <SearchIcon size={16} />
          <input className="input" type="search" placeholder="Find a variable" aria-label="Find a variable" value={query} onChange={(e) => setQuery(e.target.value)} />
        </div>
      </div>
      <p className="muted list-note">
        {step === null
          ? `${vars.length.toLocaleString()} ${vars.length === 1 ? 'variable' : 'variables'}, ${changed.toLocaleString()} changed by more than one step. Open a variable to see how it got its value.`
          : `The environment as it was after step ${step}: ${rows.length.toLocaleString()} ${rows.length === 1 ? 'variable' : 'variables'}. The ones that step sets are highlighted.`}
      </p>
      {rows.length === 0 ? (
        <div className="box"><p className="empty">No variable matches.</p></div>
      ) : (
        <div className="box">
          <ul className="env-list">
            {rows.map((r) => {
              const isOpen = open.has(r.name);
              const events = r.variable.events.filter((e) => step === null || (e.step ?? 0) <= step);
              const secret = flagged.has(`${r.name}|${r.step ?? ''}`);
              const hidden = secret && !revealed.has(r.name);
              return (
                <li key={r.name} className={`env-item${step !== null && r.step === step ? ' is-here' : ''}`}>
                  <div className="env-head">
                    <button className="env-toggle" aria-expanded={isOpen} onClick={() => toggle(r.name)}>
                      <ChevronRightIcon className="chev" />
                      <span className="env-name">{r.name}</span>
                    </button>
                    <code className="env-value">{hidden ? CONCEALED : r.value || <span className="muted">(empty)</span>}</code>
                    <span className="env-side">
                      {secret && (
                        <span className="label label-attention" title="The Secrets tab reports this value. Anyone who can pull the image can read it.">
                          <KeyIcon size={12} /> possible secret
                        </span>
                      )}
                      {r.changes > 1 && <span className="label">{r.changes} changes</span>}
                      {r.step === null
                        ? <span className="label" title="No ENV step sets it: it comes from the base image or the builder.">default</span>
                        : <span className="env-step" title={`The value comes from step ${r.step}`}>step <span className="badge">{r.step}</span></span>}
                      {secret && <RevealButton shown={!hidden} name={r.name} onToggle={() => reveal(r.name)} />}
                      <CopyButton text={`${r.name}=${r.value}`} label={`Copy ${r.name}`} />
                    </span>
                  </div>
                  {isOpen && <Events events={events} conceal={(e) => !revealed.has(r.name) && flagged.has(`${r.name}|${e.step ?? ''}`)} />}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

function Events({ events, conceal }: { events: EnvEvent[]; conceal: (event: EnvEvent) => boolean }) {
  return (
    <ol className="env-events">
      {events.map((e, i) => {
        const delta = i > 0 ? listDelta(events[i - 1].value, e.value) : null;
        return (
          <li key={i}>
            {e.step === null ? <span className="label">default</span> : <span className="badge">{e.step}</span>}
            <span className={`change ${e.kind}`}>{e.kind}</span>
            <div className="env-event-body">
              <code>{conceal(e) ? CONCEALED : e.value || '(empty)'}</code>
              {delta && !conceal(e) && (
                <ul className="env-delta">
                  {delta.added.map((entry) => <li key={`+${entry}`} className="text-success"><code>{`+ ${entry}`}</code></li>)}
                  {delta.removed.map((entry) => <li key={`-${entry}`} className="text-danger"><code>{`- ${entry}`}</code></li>)}
                </ul>
              )}
              {e.step === null && <span className="muted">No ENV step sets it: it comes from the base image or the builder.</span>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
