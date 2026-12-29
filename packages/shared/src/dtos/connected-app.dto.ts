import type { AppConnection } from "@huglead/db";
import * as z from "zod";
import { cleanAppName } from "../utils/app-name.util.js";

export const ConnectedAppSchema = z.object({
  id: z.string(),
  name: z.string().nullable().describe("Null when the app gave no readable name"),
  connectedAt: z.iso.datetime(),
});

export type ConnectedAppDto = z.infer<typeof ConnectedAppSchema>;

export const ConnectedAppListResponseSchema = z.object({
  success: z.literal(true),
  data: z.array(ConnectedAppSchema),
});

export type ConnectedAppListResponse = z.infer<typeof ConnectedAppListResponseSchema>;

export function toConnectedAppDto({ client, createdAt }: AppConnection): ConnectedAppDto {
  return {
    id: client.id,
    name: cleanAppName(client.name),
    connectedAt: createdAt.toISOString(),
  };
}
