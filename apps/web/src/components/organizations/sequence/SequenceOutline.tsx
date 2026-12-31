import type { OutlineStep } from "../../../lib/sequence-outline";

interface SequenceOutlineProps {
  steps: readonly OutlineStep[];
}

export function SequenceOutline({ steps }: Readonly<SequenceOutlineProps>) {
  return steps.length === 0 ? null : (
    <ol>
      {steps.map(({ id, path, side, text }) => (
        <li key={id}>
          {path === null ? text : `${path}: ${text}`}
          <SequenceOutline steps={side} />
        </li>
      ))}
    </ol>
  );
}
