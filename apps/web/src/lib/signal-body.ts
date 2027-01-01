import type { LeadSignalDto } from "@huglead/shared/dtos";

export interface SignalBody {
  name: "post" | "reason";
  text: string;
}

export function signalBodyOf({
  text,
  whyNow,
}: Pick<LeadSignalDto, "text" | "whyNow">): SignalBody | null {
  const bodies: SignalBody[] = [
    { name: "post", text: text?.trim() ?? "" },
    { name: "reason", text: whyNow?.trim() ?? "" },
  ];

  return bodies.find((body) => body.text !== "") ?? null;
}
