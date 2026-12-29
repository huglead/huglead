"use client";

import { routes } from "@huglead/shared/constants";
import { Button } from "@huglead/ui";
import { useXAccountsNotFound } from "../../hooks/useXAccountsNotFound";
import { canManageOrganization } from "../../lib/organization-permissions";
import { xAccountsNotFoundText } from "../../lib/x-accounts-not-found";
import { useActiveOrganization } from "../../providers/ActiveOrganizationProvider";
import { Note } from "../Note";

interface XAccountNoteProps {
  canManage: boolean;
  handles: readonly string[];
  href: string;
  page: string;
}

function XAccountNote({ canManage, handles, href, page }: Readonly<XAccountNoteProps>) {
  if (handles.length === 0) {
    return null;
  }

  return (
    <Note
      action={
        canManage ? (
          <Button
            aria-label={`Correct it under ${page}`}
            className="max-sm:w-full"
            color="neutral"
            href={href}
            size="sm"
            variant="outline"
          >
            Correct it
          </Button>
        ) : undefined
      }
      className="mb-3.5 max-sm:flex-wrap max-sm:items-start"
      tone="warning"
    >
      {xAccountsNotFoundText(handles)}
      {canManage ? null : ` An owner or admin can correct it under ${page} in the settings.`}
    </Note>
  );
}

export function XAccountNotes() {
  const { accessState, id, slug, viewerRole } = useActiveOrganization();
  const canManage = canManageOrganization(viewerRole);
  const { competitors, own } = useXAccountsNotFound({
    enabled: accessState === "normal",
    organizationId: id,
  });

  return (
    <>
      <XAccountNote
        canManage={canManage}
        handles={own}
        href={routes.organizationAccounts(slug)}
        page="Social accounts"
      />
      <XAccountNote
        canManage={canManage}
        handles={competitors}
        href={routes.organizationCompetitors(slug)}
        page="Competitors"
      />
    </>
  );
}
