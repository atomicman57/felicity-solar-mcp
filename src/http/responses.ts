export const json = (d: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(d, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
