import { emails } from "@huglead/shared/constants";

export const licenseEmailHref = `mailto:${emails.hello}?subject=${encodeURIComponent("Huglead license")}`;
