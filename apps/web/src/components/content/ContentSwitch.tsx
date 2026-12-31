"use client";

import { Switch } from "@huglead/ui";
import { useId } from "react";
import { useSetContentOn } from "../../hooks/useSetContentOn";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";

interface ContentSwitchProps {
  isOn: boolean;
}

export function ContentSwitch({ isOn }: Readonly<ContentSwitchProps>) {
  const { id: organizationId } = useActiveOrganization();
  const switchId = useId();
  const setIsOn = useSetContentOn(organizationId);

  return (
    <div className="mr-auto flex h-9 items-center gap-2.5 pr-2 text-sm/5 font-medium text-fg-soft lg:mr-1.5">
      <Switch aria-label="Social posts" checked={isOn} id={switchId} onCheckedChange={setIsOn} />
      <label className="cursor-pointer" htmlFor={switchId}>
        {isOn ? "On" : "Off"}
      </label>
    </div>
  );
}
