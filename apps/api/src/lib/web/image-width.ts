import * as z from "zod";
import { bindings } from "../../bindings.js";
import { imageStream } from "./shrink-image.js";

const ImageSizeSchema = z.object({ width: z.number() });

export async function imageWidth(image: Buffer): Promise<number> {
  return ImageSizeSchema.parse(await bindings.IMAGES.info(imageStream(image))).width;
}
