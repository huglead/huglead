"use client";

import type { DomainsOnDto } from "@huglead/shared/dtos";
import { Button, Presence } from "@huglead/ui";
import { useEffect, useRef, useState } from "react";
import { useKeepPlaceFocus } from "../../../hooks/useKeepPlaceFocus";
import { useRequestCompanyCheck } from "../../../hooks/useRequestCompanyCheck";
import { domainsView } from "../../../lib/domains";
import { hasFullAccess } from "../../../lib/organization-pages";
import { useActiveOrganization } from "../../../providers/ActiveOrganizationProvider";
import { AccountSection } from "../../account/AccountSection";
import { SectionPanel } from "../../account/SectionPanel";
import { BuyDomainDialog } from "./BuyDomainDialog";
import { CompanyCheckEmptyState } from "./CompanyCheckEmptyState";
import { DomainRow } from "./DomainRow";
import { DomainsEmptyState } from "./DomainsEmptyState";
import { DomainWebsiteEmptyState } from "./DomainWebsiteEmptyState";

interface DomainsDeskProps {
  desk: DomainsOnDto;
}

export function DomainsDesk({ desk }: Readonly<DomainsDeskProps>) {
  const organization = useActiveOrganization();
  const { id: organizationId, slug } = organization;
  const { isPending: isAsking, mutate: requestCheck } = useRequestCompanyCheck(organizationId);
  const { elementRef: buyRef, placeRef } = useKeepPlaceFocus<HTMLButtonElement>();
  const [isBuying, setIsBuying] = useState(false);
  const hasBoughtRef = useRef(false);
  const { company, domains, purchase, site } = desk;
  const { canBuy, screen } = domainsView(desk, hasFullAccess(organization));

  useEffect(() => {
    if (!isBuying && hasBoughtRef.current) {
      hasBoughtRef.current = false;
      placeRef.current?.focus({ preventScroll: true });
    }
  }, [isBuying, placeRef]);

  const buyButton = canBuy ? (
    <Button
      onClick={() => (company === "passed" ? setIsBuying(true) : requestCheck())}
      ref={buyRef}
      size={screen === "domains" ? "sm" : "md"}
      status={isAsking ? "pending" : "idle"}
    >
      Buy domain
    </Button>
  ) : null;

  return (
    <div className="outline-none" ref={placeRef} tabIndex={-1}>
      {screen === "check" && site !== null ? <CompanyCheckEmptyState site={site} /> : null}
      {screen === "website" ? <DomainWebsiteEmptyState organizationSlug={slug} /> : null}
      {screen === "empty" ? (
        <DomainsEmptyState buyButton={buyButton} purchase={purchase} site={site} />
      ) : null}
      {screen === "domains" ? (
        <SectionPanel>
          <AccountSection description="The beta includes one domain." title="Your domains">
            <ul className="flex flex-col gap-4.5">
              {domains.map((domain) => (
                <DomainRow action={buyButton} domain={domain} key={domain.id} />
              ))}
            </ul>
          </AccountSection>
        </SectionPanel>
      ) : null}

      <Presence>
        {isBuying ? (
          <BuyDomainDialog
            onBought={() => {
              hasBoughtRef.current = true;
              setIsBuying(false);
            }}
            onClose={() => setIsBuying(false)}
            organizationId={organizationId}
          />
        ) : null}
      </Presence>
    </div>
  );
}
