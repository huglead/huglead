import type { ReadableStream as WorkerReadableStream } from "@cloudflare/workers-types";
import * as z from "zod";
import { bindings } from "../../bindings.js";
import type { PublicImage } from "./public-fetch.js";

const WorkerStreamSchema = z.custom<WorkerReadableStream<Uint8Array>>(
  (value) => value instanceof ReadableStream,
);

export function imageStream(image: Buffer): WorkerReadableStream<Uint8Array> {
  return WorkerStreamSchema.parse(ReadableStream.from([image]));
}

export async function shrinkImage(image: Buffer, maxSidePx: number): Promise<PublicImage> {
  const mediaType = "image/webp";
  const shrunk = await bindings.IMAGES.input(imageStream(image))
    .transform({ fit: "scale-down", height: maxSidePx, width: maxSidePx })
    .output({ anim: false, format: mediaType });

  return { body: Buffer.from(await shrunk.response().arrayBuffer()), mediaType };
}
