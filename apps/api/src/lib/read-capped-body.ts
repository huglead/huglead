export async function readBodyStart(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Buffer> {
  const reader = body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;

  while (total < maxBytes) {
    const { done, value } = await reader.read();

    if (done) {
      break;
    }

    if (value) {
      chunks.push(Buffer.from(value));
      total += value.byteLength;
    }
  }

  await reader.cancel();
  return Buffer.concat(chunks, Math.min(total, maxBytes));
}

export async function readCappedBody(
  body: ReadableStream<Uint8Array>,
  maxBytes: number,
): Promise<Buffer | null> {
  const start = await readBodyStart(body, maxBytes + 1);
  return start.byteLength > maxBytes ? null : start;
}
