import { SEVERITY_LABEL } from '../../lib/severity';
import type { Severity } from '../../lib/severity';

// How serious a vulnerability is, in the same words and colours as the severity of a
// secret. `null` is a finding no advisory rates: it says so, and is never guessed.
// Every label has the same width, so the column it sits in stays straight.
export function SeverityLabel({ level, title }: { level: Severity | null; title?: string }) {
  return <span className={`label sev sev-${level ?? 'unrated'}`} title={title}>{level ? SEVERITY_LABEL[level] : 'Unrated'}</span>;
}
