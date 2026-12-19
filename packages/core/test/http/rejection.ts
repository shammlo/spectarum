/**
 * Resolves with the error a promise rejects with; fails if it resolves, or if `type` is given
 * and the error is not an instance of it.
 */
export async function rejection<E = Error>(
  promise: Promise<unknown>,
  type?: abstract new (...args: never[]) => E,
): Promise<E> {
  try {
    await promise;
  } catch (error) {
    if (type && !(error instanceof type)) {
      throw new Error(`Expected a ${type.name}, got: ${String(error)}`, { cause: error });
    }
    return error as E;
  }
  throw new Error("Expected the promise to reject, but it resolved.");
}
