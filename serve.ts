import { DEFAULT_PORT, startServer } from "./src/server.ts";

function arg(name: string, fallback: string): string {
  const index = process.argv.indexOf(name);
  return index >= 0 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}

const port = Number(arg("--port", process.env.MAGPIE_FREE_APIS_PORT || String(DEFAULT_PORT)));
const info = await startServer({ port });
console.log(`[magpie-free-llm-apis] listening on ${info.url}`);
if (info.reused) console.log("[magpie-free-llm-apis] another copy was already serving this port");
