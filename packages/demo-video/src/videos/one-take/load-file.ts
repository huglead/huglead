export async function loadFile(url: string): Promise<Blob> {
  const response = await fetch(url);

  if (!response.ok) {
    throw new Error(`${url} did not load: status ${response.status}.`);
  }

  return response.blob();
}

/** For `use`: loads at the first call and gives every frame the same promise, even one that failed. */
export function loadedOnce<T>(load: () => Promise<T>): () => Promise<T> {
  let loading: Promise<T> | null = null;

  return () => {
    loading ??= load();
    return loading;
  };
}
