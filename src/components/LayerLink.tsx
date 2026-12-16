import type { OwnerStep } from '../hooks/useLayerStore';
import { opKind } from './op';

// The layer and the Dockerfile instruction behind something a tab reports. It
// opens what that layer changes, in the Files tab.
// `args` replaces the instruction text, for a tab that must not show it as it is.
export function LayerLink({ step, args = step.args, onOpen }: { step: OwnerStep; args?: string; onOpen: () => void }) {
  return (
    <button type="button" className="layer-link" onClick={onOpen} title={`Layer ${step.number}: ${step.op} ${args}. Open the files it changes.`}>
      <span className="badge">{step.number}</span>
      <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
      <code>{args}</code>
    </button>
  );
}
