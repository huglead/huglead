import { externalImageSrc } from "@huglead/shared/utils";
import { cn } from "@huglead/ui";
import { ImageTile } from "../../ImageTile";

interface CompanyLogoProps {
  className?: string;
  logoUrl: string | null;
  name: string;
}

export function CompanyLogo({ className, logoUrl, name }: Readonly<CompanyLogoProps>) {
  return (
    <ImageTile
      className={cn("size-9", className)}
      name={name}
      src={externalImageSrc(logoUrl, ["brand", "linkedin"])}
    />
  );
}
