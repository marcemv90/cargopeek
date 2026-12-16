// Menu rows for choosing a layer: its number, instruction and size.
import type { ReactNode } from 'react';
import type { OwnerStep } from '../hooks/useLayerStore';
import { formatSize } from '../lib/image';
import { opKind } from './op';
import type { MenuOption } from './ui/SelectMenu';

export const layerRow = (step: OwnerStep): ReactNode => (
  <span className="pick">
    <span className="badge">{step.number}</span>
    <span className={`op op-${opKind(step.op)}`}>{step.op}</span>
    <code>{step.args}</code>
    <span className="size">{formatSize(step.layer.size)}</span>
  </span>
);

// One option per layer, valued by its 0-based index. `before` options go first.
export const layerOptions = (owners: OwnerStep[], before: MenuOption[] = []): MenuOption[] => [
  ...before,
  ...owners.map((s, i) => ({
    value: String(i),
    label: layerRow(s),
    buttonLabel: <span className="pick"><span className="badge">{s.number}</span><span className={`op op-${opKind(s.op)}`}>{s.op}</span></span>,
    search: `${s.number} ${s.op} ${s.args}`,
  })),
];
