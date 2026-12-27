import { Link } from "@huglead/ui";
import type { ProfileLink as Profile } from "../../lib/profile-links";
import { signalSourceIcons } from "./signal-source-icons";

export function ProfileLink({ description, label, network, url }: Readonly<Profile>) {
  const Icon = signalSourceIcons[network];

  return (
    <Link
      aria-label={description}
      className="flex w-fit max-w-full items-start gap-2.5 text-sm/5"
      href={url}
      rel="noopener noreferrer"
      target="_blank"
    >
      <span className="flex h-5 shrink-0 items-center text-fg">
        <Icon className="size-4" />
      </span>
      <span className="min-w-0 wrap-anywhere">{label}</span>
    </Link>
  );
}
