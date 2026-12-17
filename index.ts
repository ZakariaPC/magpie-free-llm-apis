import { DEFAULT_PORT, startServer, type ServerInfo } from "./src/server.ts";

let started: Promise<ServerInfo> | null = null;

// Magpie loads this module in its Bun plugin host and calls every exported
// function as a plugin. Export only the OpenCode v1 default { id, server }
// object so the host starts the page's local service and nothing else.
export default {
  id: "magpie-free-llm-apis",
  server: async (_input: unknown, options?: { port?: number | string }): Promise<Record<string, never>> => {
    if (!started) {
      const rawPort = Number(options?.port);
      const port = Number.isInteger(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : DEFAULT_PORT;
      started = startServer({ port }).catch((error) => {
        started = null;
        throw error;
      });
    }
    const info = await started;
    if (!info.reused) {
      console.log(`[magpie-free-llm-apis] listening on ${info.url}`);
    }
    return {};
  },
};
