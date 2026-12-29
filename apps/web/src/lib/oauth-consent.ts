import { httpStatus } from "@huglead/shared/constants";
import { cleanAppName } from "@huglead/shared/utils";
import * as z from "zod";
import { ApiError } from "./api-response";
import { authClient } from "./auth-client";
import { isWebAddress } from "./oauth-request";

const UNNAMED_ASSISTANT = "an assistant";
const EXPIRED_REQUEST = "invalid_signature";

const AssistantSchema = z.object({ client_name: z.string().nullish() });
const AnswerSchema = z.object({ redirect: z.literal(true), url: z.url() });
const RefusalSchema = z.object({ error: z.string() });

const unknownClientStatuses: ReadonlySet<number> = new Set([
  httpStatus.BAD_REQUEST,
  httpStatus.NOT_FOUND,
]);

export interface Assistant {
  name: string;
}

export type ConsentOutcome = "expired" | "leaving" | "sentToApp" | "signedOut";

export async function fetchAssistant(clientId: string): Promise<Assistant | null> {
  const { data, error } = await authClient.$fetch("/oauth2/public-client", {
    output: AssistantSchema,
    query: { client_id: clientId },
  });

  if (error === null) {
    return { name: cleanAppName(data.client_name) ?? UNNAMED_ASSISTANT };
  }

  if (unknownClientStatuses.has(error.status)) {
    return null;
  }

  throw new ApiError("Couldn't load the assistant", error.status);
}

export async function sendConsentDecision(
  accept: boolean,
  signedRequest: string,
): Promise<ConsentOutcome> {
  const { data, error } = await authClient.$fetch("/oauth2/consent", {
    body: { accept, oauth_query: signedRequest },
    method: "POST",
    output: AnswerSchema,
  });

  if (error === null) {
    return isWebAddress(data.url) ? "leaving" : "sentToApp";
  }

  if (error.status === httpStatus.UNAUTHORIZED) {
    return "signedOut";
  }

  if (RefusalSchema.safeParse(error).data?.error === EXPIRED_REQUEST) {
    return "expired";
  }

  throw new ApiError("Couldn't send the consent decision", error.status);
}
