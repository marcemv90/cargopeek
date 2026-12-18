import type { Step } from './image';
import { maskInstruction } from './secrets';

// The build history of an image written as a Dockerfile, to read or to paste somewhere.
// A registry keeps the instruction that made each layer and not the file it came from, so
// this is an approximation and the first lines say so: a COPY shows what was copied by its
// digest, not by its path, and a build with several stages shows the last one only. It is
// the history step for step, with what the Secrets scan reports in a line masked, so a
// copy pasted into a chat or a pull request does not carry a credential along.
export function toDockerfile(steps: readonly Step[], ref: string): string {
  const lines = steps.filter((step) => step.op !== 'LAYER').map((step) => `${step.op} ${maskInstruction(step.op, step.args)}`.trimEnd());
  return [
    `# Reconstructed from the build history of ${ref}.`,
    '# A registry keeps what ran at each step, not the Dockerfile itself: COPY and ADD show a',
    '# digest where the original had a path, and a build in several stages shows the last one.',
    '# Credentials the Secrets tab reports are masked.',
    '',
    ...(lines.length ? lines : ['# This image has no build history.']),
    '',
  ].join('\n');
}

// The name of the file saved where there is no clipboard.
export const DOCKERFILE_NAME = 'Dockerfile';
