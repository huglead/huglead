import { externalImageSrc } from "@huglead/shared/utils";
import { cn } from "@huglead/ui";
import { ImageTile } from "../../ImageTile";

interface CompanyLogoProps {
  className?: string;
  logoUrl: string | null;
  name: string;
  onError?: () => void;
}

export function CompanyLogo({ className, logoUrl, name, onError }: Readonly<CompanyLogoProps>) {
  return (
    <ImageTile
      className={cn("size-9", className)}
      name={name}
      onError={onError}
      src={externalImageSrc(logoUrl, ["brand", "linkedin", "x"])}
    />
  );
}
