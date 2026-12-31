"use client";

import { RadioGroup } from "@base-ui/react/radio-group";
import { routes } from "@huglead/shared/constants";
import type { SequenceTemplate } from "@huglead/shared/dtos";
import { recommendedTemplate, sequenceTemplates, templateSteps } from "@huglead/shared/sequence";
import { Button } from "@huglead/ui";
import { useState } from "react";
import { toast } from "sonner";
import { usePickSequence } from "../../../hooks/usePickSequence";
import { campaignErrorText } from "../../../lib/campaigns";
import { isSequenceOutdated } from "../../../lib/sequences";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AppPage } from "../../shell/AppPage";
import { TemplateCard } from "./TemplateCard";

interface PickSequencePageProps {
  campaignId: string;
  isLapsed: boolean;
  onOutdated: () => void;
  onPicked: () => void;
}

const TITLE = "Pick a sequence";
const NOT_PICKED_VERSION = 0;

function createCards() {
  return sequenceTemplates.map(({ id, name }) => ({ id, name, steps: templateSteps(id) }));
}

export function PickSequencePage({
  campaignId,
  isLapsed,
  onOutdated,
  onPicked,
}: Readonly<PickSequencePageProps>) {
  const { id: organizationId, slug } = useActiveOrganization();
  const [cards] = useState(createCards);
  const [template, setTemplate] = useState<SequenceTemplate>(recommendedTemplate);
  const { isPending, mutate: pick } = usePickSequence({ campaignId, organizationId });

  const continueWithIt = () => {
    onPicked();
    pick(
      { template, version: NOT_PICKED_VERSION },
      {
        onError: (err) => {
          if (isSequenceOutdated(err)) {
            toast.error("Somebody else changed the steps. This is the newest version.");
            onOutdated();
          } else {
            toast.error(campaignErrorText(err, "Couldn't save the sequence. Try again."));
          }
        },
      },
    );
  };

  return (
    <AppPage title={TITLE}>
      <div className="flex flex-col rounded-panel bg-bg shadow-panel">
        <RadioGroup
          aria-label={TITLE}
          className="grid gap-3.5 p-4 min-[26rem]:grid-cols-2 sm:p-6 md:grid-cols-4"
          disabled={isPending}
          onValueChange={(next: SequenceTemplate) => setTemplate(next)}
          value={template}
        >
          {cards.map((card) => (
            <TemplateCard key={card.id} {...card} />
          ))}
        </RadioGroup>
        <div className="flex items-center justify-between gap-2 rounded-b-panel border-t border-border bg-bg-dialog-footer px-4 py-3.5 sm:px-6">
          <Button color="neutral" href={routes.organizationCampaigns(slug)} variant="outline">
            Back
          </Button>
          <Button
            disabled={isLapsed}
            onClick={continueWithIt}
            status={isPending ? "pending" : "idle"}
          >
            Continue
          </Button>
        </div>
      </div>
    </AppPage>
  );
}
