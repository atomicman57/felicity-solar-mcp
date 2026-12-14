import { createServer } from "../../src/tools/server.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
globalThis.fetch = async () => {
  throw new Error("Network disabled for offline demo");
};
const fake = {
  plants: async () => ({
    items: [{ plantName: "Synthetic solar demo", status: "online", capacity: 5 }],
    complete: true,
  }),
};
await createServer(fake).connect(new StdioServerTransport());
