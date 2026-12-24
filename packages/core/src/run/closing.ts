/**
 * What a test file opened and must close when it ends, such as an app's session on a device. Shared
 * by the package that opens it and the runner that knows when the file is done.
 */
const open = new Set<() => Promise<void>>();

/** Closes `close`'s resource when the test file ends, unless the function returned is called first. */
export function closeAtEnd(close: () => Promise<void>): () => void {
  open.add(close);
  return () => void open.delete(close);
}

/** Closes all that is still open. A runner calls it after a file's tests. */
export async function closeOpened(): Promise<void> {
  const closing = [...open];
  open.clear();
  await Promise.all(closing.map((close) => close()));
}
