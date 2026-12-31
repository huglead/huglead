import type { SequenceNumber } from "../../../lib/sequences";

const NO_NUMBER = "\u2013";

export function CampaignNumber({ count, label, share }: Readonly<SequenceNumber>) {
  return (
    <span className="flex items-baseline gap-1.5 text-sm/5 tabular-nums md:block md:text-right">
      <span className="text-dense text-fg-muted md:sr-only">{label}</span>{" "}
      {count === null || count === 0 ? (
        <span className="text-fg-subtle">{count ?? NO_NUMBER}</span>
      ) : (
        <span className="font-medium">{count.toLocaleString("en-US")}</span>
      )}
      {share === null ? null : <span className="text-dense text-fg-muted md:ml-1.5">{share}%</span>}
    </span>
  );
}
