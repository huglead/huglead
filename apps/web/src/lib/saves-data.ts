import * as z from "zod";

const dataSaverSchema = z.object({ connection: z.object({ saveData: z.literal(true) }) });

export function savesData(): boolean {
  return dataSaverSchema.safeParse(navigator).success;
}
