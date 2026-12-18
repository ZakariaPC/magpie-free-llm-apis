import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { DatasetStore } from "../src/dataset.ts";
import { fetchText, parseFreeLlmData } from "../src/sources.ts";
import { buildImportLink } from "../src/import-link.ts";
import type { Snapshot } from "../src/types.ts";

/**
 * Checks the list against today's live data. It needs the network and the
 * lists change daily, so it is not part of the usual run:
 *
 *   FREE_APIS_LIVE=1 bun test test/live.test.ts
 */

const LIVE = process.env.FREE_APIS_LIVE === "1";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

describe.skipIf(!LIVE)("the live list", () => {
  let store: DatasetStore;
  let snapshot: Snapshot;

  beforeAll(async () => {
    store = new DatasetStore({ timeoutMs: 30_000 });
    snapshot = await store.get({ refresh: true });
    // The community lists are hosted on a few public services that now and
    // then drop a request; one quiet retry tells a hiccup from an outage.
    if (snapshot.warnings.length) {
      await new Promise((resolve) => setTimeout(resolve, 4000));
      snapshot = await store.get({ refresh: true });
    }
  }, 120_000);

  afterAll(async () => {
    // Nothing is left running, but the handle is closed for tidiness.
    await Promise.resolve();
  });

  test("loads all four sources without a warning", () => {
    for (const name of ["mnfst", "openfreellm", "hub", "freellm"] as const) {
      expect(snapshot.sources[name].ok).toBe(true);
    }
    expect(snapshot.warnings).toEqual([]);
    const entries = snapshot.providers.reduce((sum, item) => sum + item.models.length, 0);
    console.log(`[live] kept ${snapshot.providers.length} providers, ${entries} model entries`);
    console.log(`[live] left out: ${JSON.stringify(snapshot.filtered)}`);
  });

  test("none of the retired free tiers is on the list", () => {
    const kept = snapshot.providers.map((item) => item.name);
    for (const name of ["Mistral AI", "Ollama Cloud", "Chutes.ai", "Glhf.chat", "Grok (xAI)", "LLM7.io"]) {
      expect(kept).not.toContain(name);
    }
    for (const name of ["Moark (Gitee AI)", "Volcengine Ark (ByteDance Doubao)", "Cerebras"]) {
      expect(kept).not.toContain(name);
    }
    // Every one left out says why.
    expect(snapshot.excluded.length).toBeGreaterThan(0);
    expect(snapshot.excluded.every((item) => item.reason.length > 20)).toBe(true);
  });

  test("warns about the Mercury wind-down with its end date", () => {
    const mercury = snapshot.providers.find((item) => item.baseUrl.includes("api.inceptionlabs.ai"));
    if (!mercury) return; // after December 28, 2026 it has retired itself
    expect(mercury.endsOn).toBe("2026-12-28");
    expect(mercury.notes.startsWith("Mercury API wind-down")).toBe(true);
  });

  test("xKiro shows no Card? badge and Plugsky carries the curated notes", () => {
    expect(snapshot.providers.find((item) => item.id === "xkiro")?.cardRequired).toBe(false);
    const plugsky = snapshot.providers.find((item) => item.id === "plugsky");
    expect(plugsky?.sources).toEqual(["custom", "free-llm"]);
    expect(plugsky?.notes).toContain("Older accounts keep 500 RPD / 250K TPD until migration");
  });

  test("every addable provider has a reachable https key page and keys= in its link: none missing", async () => {
    const addable = snapshot.providers.filter((item) => item.importable);
    const missing: string[] = [];
    for (const item of addable) {
      if (!/^https:\/\//.test(item.keysUrl)) missing.push(`${item.id}: no https key page`);
      else if (new URL(buildImportLink(item)).searchParams.get("keys") !== item.keysUrl) {
        missing.push(`${item.id}: keys= differs from the key page`);
      }
    }
    expect(missing).toEqual([]);

    // The page itself has to exist. A bot wall (401/403/406/429) is fine: a
    // browser gets through where this check cannot; a dead host or a
    // missing page (404/410/5xx, no DNS name, no answer) is not.
    const dead: string[] = [];
    await Promise.all(
      addable.map(async (item) => {
        if (!/^https:\/\//.test(item.keysUrl)) return;
        let status = 0;
        try {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 20_000);
          try {
            const res = await fetch(item.keysUrl, {
              method: "GET",
              redirect: "follow",
              signal: controller.signal,
              headers: {
                "User-Agent":
                  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
                Accept: "text/html,application/xhtml+xml",
              },
            });
            status = res.status;
            try {
              await res.body?.cancel?.();
            } catch {
              // ignore
            }
          } finally {
            clearTimeout(timer);
          }
        } catch {
          status = 0;
        }
        if (status === 0 || status === 404 || status === 410 || status >= 500) {
          dead.push(`${item.id}: ${hostOf(item.keysUrl)} answered ${status || "nothing"}`);
        }
      }),
    );
    expect(dead).toEqual([]);
    console.log(`[live] ${addable.length} addable providers, 0 missing keys=, 0 dead key pages`);
  }, 120_000);

  test("both Free-LLM URLs give the same catalog", async () => {
    const [primary, fallback] = await Promise.all([
      fetchText("https://free-llm.com/catalog.json"),
      fetchText("https://cdn.jsdelivr.net/gh/nejib1/Free-LLM@main/data/providers.json"),
    ]);
    const a = parseFreeLlmData(primary);
    const b = parseFreeLlmData(fallback);
    expect(a.schemaVersion).toBe(2);
    expect(a.updatedAt).toBe(b.updatedAt);
    expect(a.providers.map((row) => row.slug)).toEqual(b.providers.map((row) => row.slug));
    console.log(`[live] Free-LLM catalog: ${a.providers.length} providers, updated ${a.updatedAt}`);
  }, 60_000);
});
