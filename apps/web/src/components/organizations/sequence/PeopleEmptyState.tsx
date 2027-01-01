import { UsersIcon } from "@heroicons/react/24/outline";
import { EmptyState } from "../../EmptyState";

export function PeopleEmptyState() {
  return <EmptyState framed={false} icon={UsersIcon} title="Nobody is here now" />;
}
