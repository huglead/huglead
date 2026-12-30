import { writeVersions } from "../content/write-versions.js";
import { writingRequestOf } from "../content/writing-request.js";
import type { EngineMessageOf } from "../messages.js";

export async function contentWriteJob(message: EngineMessageOf<"content.write">): Promise<void> {
  await writeVersions(writingRequestOf(message), message.userId);
}
