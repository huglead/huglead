"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { productLimits } from "@huglead/shared/constants";
import { Fieldset, LabeledField, Text, Textarea } from "@huglead/ui";
import { useRouter } from "next/navigation";
import { useEffect, useId } from "react";
import { useForm } from "react-hook-form";
import { useCreateCampaign } from "../../../hooks/useCreateCampaign";
import { failedLabel } from "../../../lib/async-labels";
import {
  campaignErrorText,
  campaignHref,
  isNameTaken,
  type NewCampaignForm,
  NewCampaignFormSchema,
} from "../../../lib/campaigns";
import { GroupError } from "../../forms/GroupError";
import { LabeledNameField } from "../../forms/LabeledNameField";
import { ModalFormShell } from "../../ModalFormShell";

const FAILED_TEXT = "Couldn't create the campaign. Try again.";

interface NewCampaignDialogProps {
  nextPage: (organizationSlug: string) => string;
  onClose: () => void;
  organizationId: string;
  organizationSlug: string;
}

export function NewCampaignDialog({
  nextPage,
  onClose,
  organizationId,
  organizationSlug,
}: Readonly<NewCampaignDialogProps>) {
  const idealCustomerId = useId();
  const router = useRouter();
  const { error, isPending, mutate: createCampaign, status } = useCreateCampaign(organizationId);
  const {
    formState: { errors },
    handleSubmit,
    register,
    setError,
    setFocus,
  } = useForm<NewCampaignForm>({
    defaultValues: { idealCustomer: "", name: "" },
    resolver: zodResolver(NewCampaignFormSchema),
  });
  const isLocked = isPending || status === "success";
  const isTaken = isNameTaken(error);

  useEffect(() => {
    if (isTaken) {
      setFocus("name");
    }
  }, [isTaken, setFocus]);

  const onSubmit = handleSubmit((campaign) => {
    createCampaign(campaign, {
      onError: (err) => {
        if (isNameTaken(err)) {
          setError("name", { message: campaignErrorText(err, FAILED_TEXT) });
        }
      },
      onSuccess: ({ campaign: { id } }) => {
        router.push(campaignHref(nextPage(organizationSlug), id));
      },
    });
  });

  return (
    <ModalFormShell
      disabled={isLocked}
      doneLabel="Created"
      failedLabel={failedLabel("create")}
      invalid={false}
      locked={isLocked}
      onClose={onClose}
      onSubmit={onSubmit}
      status={status}
      submitLabel={isPending ? "Creating\u2026" : "Create campaign"}
      title="New campaign"
    >
      <Fieldset className="contents" disabled={isLocked}>
        <LabeledNameField
          autoComplete="off"
          autoFocus
          error={errors.name?.message}
          label="Name"
          maxLength={productLimits.campaignName.MAX_LENGTH}
          placeholder="Dental clinics"
          registration={register("name")}
        />
        <LabeledField
          error={errors.idealCustomer?.message}
          htmlFor={idealCustomerId}
          label="Who is it for?"
          required
        >
          <Textarea
            aria-required
            id={idealCustomerId}
            maxLength={productLimits.idealCustomer.MAX_LENGTH}
            placeholder="Owners of small dental clinics who still take bookings by phone"
            {...register("idealCustomer")}
          />
        </LabeledField>
      </Fieldset>
      <Text className="text-dense/4.5 text-fg-muted empty:sr-only" role="status">
        {isPending ? "Huglead is choosing whom to look for. This can take up to a minute." : null}
      </Text>
      <GroupError>
        {error === null || isTaken ? undefined : campaignErrorText(error, FAILED_TEXT)}
      </GroupError>
    </ModalFormShell>
  );
}
