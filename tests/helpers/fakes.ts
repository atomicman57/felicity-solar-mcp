/** Partial test doubles implement only the members exercised by each test. */
export const fake = <T>(value: unknown): T => value as T;
