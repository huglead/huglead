"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { productLimits } from "@huglead/shared/constants";
import type { CampaignDto } from "@huglead/shared/dtos";
import { useForm } from "react-hook-form";
import { useAfterDone } from "../../../hooks/useAfterDone";
import { useUpdateCampaign } from "../../../hooks/useUpdateCampaign";
import { failedLabel } from "../../../lib/async-labels";
import {
  campaignErrorText,
  type CampaignNameForm,
  CampaignNameFormSchema,
} from "../../../lib/campaigns";
import { LabeledNameField } from "../../forms/LabeledNameField";
import { ModalFormShell } from "../../ModalFormShell";

interface RenameCampaignDialogProps {
  campaign: CampaignDto;
  onClose: () => void;
  organizationId: string;
}

export function RenameCampaignDialog({
  campaign: { id: campaignId, name },
  onClose,
  organizationId,
}: Readonly<RenameCampaignDialogProps>) {
  const { isPending, mutateAsync, status } = useUpdateCampaign({ campaignId, organizationId });
  const { afterDone } = useAfterDone(onClose);
  const {
    formState: { errors },
    handleSubmit,
    register,
    setError,
  } = useForm<CampaignNameForm>({
    defaultValues: { name },
    resolver: zodResolver(CampaignNameFormSchema),
  });

  const onSubmit = handleSubmit(async (renamed) => {
    if (renamed.name === name) {
      onClose();
      return;
    }

    try {
      await mutateAsync(renamed);
      afterDone();
    } catch (err) {
      setError(
        "name",
        { message: campaignErrorText(err, "Couldn't rename the campaign. Try again.") },
        { shouldFocus: true },
      );
    }
  });

  return (
    <ModalFormShell
      disabled={isPending}
      doneLabel="Saved"
      failedLabel={failedLabel("save")}
      invalid={false}
      onClose={onClose}
      onSubmit={onSubmit}
      status={status}
      submitLabel={isPending ? "Saving\u2026" : "Save"}
      title="Rename campaign"
    >
      <LabeledNameField
        autoComplete="off"
        autoFocus
        error={errors.name?.message}
        label="Name"
        maxLength={productLimits.campaignName.MAX_LENGTH}
        registration={register("name")}
      />
    </ModalFormShell>
  );
}
