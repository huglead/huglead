import { profileImageSrc } from "@huglead/shared/utils";
import { ImageTile } from "./ImageTile";

interface OrganizationTileProps {
  className?: string;
  logoUrl: string | null | undefined;
  name: string;
}

export function OrganizationTile({ className, logoUrl, name }: Readonly<OrganizationTileProps>) {
  return <ImageTile className={className} name={name} src={profileImageSrc(logoUrl)} />;
}
