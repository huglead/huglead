import { AccountSection } from "../../account/AccountSection";
import { SectionPanel } from "../../account/SectionPanel";
import { FieldSkeleton } from "../../forms/FieldSkeleton";

export function KeywordsSkeleton() {
  return (
    <SectionPanel>
      <AccountSection title="What to search for">
        <FieldSkeleton />
      </AccountSection>
    </SectionPanel>
  );
}
