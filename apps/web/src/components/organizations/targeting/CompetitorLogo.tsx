"use client";

import { isSvgImage } from "@huglead/shared/utils";
import { useState } from "react";
import { useCompanyLogo } from "../../../hooks/useCompanyLogo";
import type { Competitor } from "../../../lib/competitors";
import { CompanyLogo } from "./CompanyLogo";

interface CompetitorLogoProps {
  canLookUp: boolean;
  className?: string;
  competitor: Competitor;
  organizationId: string;
}

export function CompetitorLogo({
  canLookUp,
  className,
  competitor,
  organizationId,
}: Readonly<CompetitorLogoProps>) {
  const { logoUrl: stored, name } = competitor;
  const [failed, setFailed] = useState<readonly (string | null)[]>([]);
  const canTurnWhite = stored !== null && isSvgImage(stored);
  const isMissing = stored === null || canTurnWhite || failed.includes(stored);
  const found = useCompanyLogo({
    company: competitor,
    enabled: canLookUp && isMissing,
    organizationId,
  });
  const logoUrl =
    [isMissing ? found : null, stored].find((url) => url !== null && !failed.includes(url)) ?? null;

  return (
    <CompanyLogo
      className={className}
      logoUrl={logoUrl}
      name={name}
      onError={() => setFailed([...failed, logoUrl])}
    />
  );
}
