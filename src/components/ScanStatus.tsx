// What the vulnerability scan says while it has no results: waiting for the user, turned
// off, reading the layers, looking packages up, or failed. Shared by the image page and
// the tag comparison; `subject` says what is being checked.
import type { VulnScan } from '../hooks/useVulnScan';
import { formatSize } from '../lib/image';
import { ProgressBar } from './ui/ProgressBar';

export type Unfinished = Exclude<VulnScan, { status: 'done' }>;

interface Props {
  scan: Unfinished;
  onScan: () => void;
  // False when there is nothing to read yet, so the button would do nothing.
  canStart: boolean;
  subject: 'image' | 'tags';
}

export function ScanStatus({ scan, onScan, canStart, subject }: Props) {
  const these = subject === 'tags' ? 'these two tags' : 'this image';
  switch (scan.status) {
    case 'idle': {
      const { why, remaining } = scan;
      return (
        <div className="box">
          <div className="box-body">
            <p><strong>Check {these} for known vulnerabilities.</strong></p>
            <p className="muted">
              {why === 'private' && `${subject === 'tags' ? 'These images come' : 'This image comes'} from one of the private hosts of this server, so nothing about ${subject === 'tags' ? 'them' : 'it'} is sent to OSV.dev unless you ask. `}
              {why === 'large' && `Reading ${subject === 'tags' ? 'them' : 'it'} takes a long download (${formatSize(remaining)} of layers), so it does not start on its own. `}
              {why === 'manual' && 'This server did not say whether the check may start on its own, so it waits for you. '}
              Every layer is read in your browser to list what is installed: the packages of the system and the libraries of the applications.
              {why !== 'large' && remaining > 0 ? ` That downloads ${formatSize(remaining)} of layers.` : ''}
            </p>
            <p className="muted">
              Then cargopeek asks OSV.dev (api.osv.dev) about them. Only package names and versions are sent, never files or the image name.
            </p>
            <div className="step-actions">
              <button className="btn btn-primary" onClick={onScan} disabled={!canStart}>Scan for vulnerabilities</button>
            </div>
          </div>
        </div>
      );
    }
    case 'off':
      return (
        <div className="box">
          <p className="empty">The check for vulnerabilities is turned off on this server, so no package name leaves it.</p>
        </div>
      );
    case 'reading':
      // The progress of the download is the card the page shows above the tabs.
      return (
        <div className="box" aria-live="polite">
          <div className="box-body"><p><span className="spinner" /> Reading the layers to list the installed packages...</p></div>
        </div>
      );
    case 'layer-error':
    case 'error':
      return (
        <div className="error-box">
          <p>{scan.message}</p>
          <button className="btn" onClick={onScan}>Retry</button>
        </div>
      );
    case 'checking': {
      const { progress } = scan;
      const percent = progress.phase === 'details' && progress.total ? (progress.done / progress.total) * 100 : 0;
      return (
        <div className="box" aria-live="polite">
          <div className="box-body">
            <p><span className="spinner" /> {progress.phase === 'matching'
              ? 'Looking up the packages in OSV.dev...'
              : `Reading vulnerability records: ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}`}</p>
            <ProgressBar size="lg" active percent={percent} label="Reading vulnerability records" />
          </div>
        </div>
      );
    }
  }
}
