/** Structured diagnostics deliberately exclude messages, paths and identifiers. */
export function logFailure(event: string, error: unknown): void {
  console.warn(
    JSON.stringify({ event, name: error instanceof Error ? error.name : "UnknownError" }),
  );
}
