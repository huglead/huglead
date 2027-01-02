import { GlobeAltIcon } from "@heroicons/react/24/outline";
import { EmptyState } from "../../EmptyState";

export function MailboxesUnavailableEmptyState() {
  return <EmptyState icon={GlobeAltIcon} title="Mailboxes aren't available yet" />;
}
