import type { createServer } from "../../src/tools/control-tools.js";
export interface Profile {
  profile: string;
  tools: { name: string; inputSchema: unknown }[];
  calls: unknown[];
}
export function replay(factory: typeof createServer): Promise<Profile[]>;
