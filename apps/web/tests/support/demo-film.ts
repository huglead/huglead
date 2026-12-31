import { httpStatus } from "@huglead/shared/constants";
import type { Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { e2eCdnUrl } from "../web-servers";

const DEMO_FOLDER = path.resolve(import.meta.dirname, "../../../../packages/iac/assets/demo");
const RANGE = /^bytes=(\d+)-(\d*)$/u;

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".jpg": "image/jpeg",
  ".mp4": "video/mp4",
};

export async function stubDemoFilm(page: Page): Promise<void> {
  await page.route(`${e2eCdnUrl}/demo/**`, async (route) => {
    const request = route.request();
    const name = path.basename(new URL(request.url()).pathname);
    const file = await readFile(path.join(DEMO_FOLDER, name));
    const contentType = CONTENT_TYPES[path.extname(name)];
    const [, first, last] = RANGE.exec(request.headers()["range"] ?? "") ?? [];

    if (first === undefined) {
      await route.fulfill({
        status: httpStatus.OK,
        contentType,
        body: file,
        headers: { "accept-ranges": "bytes" },
      });

      return;
    }

    const start = Number(first);
    const end = last === undefined || last === "" ? file.length - 1 : Number(last);

    await route.fulfill({
      status: httpStatus.PARTIAL_CONTENT,
      contentType,
      body: file.subarray(start, end + 1),
      headers: {
        "accept-ranges": "bytes",
        "content-range": `bytes ${start}-${end}/${file.length}`,
      },
    });
  });
}
