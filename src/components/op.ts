// Colour group of a Dockerfile instruction, for the chips next to each step.
export type OpKind = 'run' | 'copy' | 'run-meta' | 'cmd' | 'meta';

export function opKind(op: string): OpKind {
  if (op === 'RUN') return 'run';
  if (op === 'COPY' || op === 'ADD') return 'copy';
  if (op === 'CMD' || op === 'ENTRYPOINT') return 'cmd';
  return 'meta';
}
