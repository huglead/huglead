export class ReadRefusedError extends Error {}

export async function unlessRefused<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (err) {
    if (err instanceof ReadRefusedError) {
      return null;
    }

    throw err;
  }
}
