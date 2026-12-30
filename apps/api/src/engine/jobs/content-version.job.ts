import { lookAtVersion, sendVersion } from "../content-posts/send-version.js";
import type { EngineMessageOf } from "../messages.js";

export async function sendVersionJob({
  versionId,
}: EngineMessageOf<"content.send">): Promise<void> {
  await sendVersion(versionId);
}

export async function lookAtVersionJob({
  versionId,
}: EngineMessageOf<"content.look">): Promise<void> {
  await lookAtVersion(versionId);
}
