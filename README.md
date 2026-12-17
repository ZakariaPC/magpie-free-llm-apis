# magpie-free-llm-apis

Repository: **https://github.com/ZakariaPC/magpie-free-llm-apis**

A **Magpie Page Plugin (with a Bun host)** that adds a **Free APIs** tab to Magpie's sidebar. It fetches, merges and deduplicates free LLM API providers from two live GitHub repositories, so you can browse them inside Magpie, open a provider's key page in your default browser, and start Magpie's native provider import flow prefilled with the provider's name, base URL and models.

## What it does

- **Dual-source, live data** — fetches `mnfst/awesome-free-llm-apis` (`data.json` + its README) and `open-free-llm-api/awesome-freellm-apis` (`status.json` + `README.md`) in parallel with a timeout and graceful degradation.
- **Merged, deduplicated providers** — matches providers by normalized base URL, canonical name/aliases and normalized domain, combining richer model lists from one source with live status, rate limits and key pages from the other.
- **OpenAI-compatible endpoints preferred** — when a source lists a native endpoint *and* an OpenAI-compatible one (Cohere, Gemini, Cloudflare Workers AI), the compatible one is used, so the provider can be added to Magpie directly.
- **Provider logos** — each card shows the provider's own favicon, and `Add to Magpie` hands Magpie an `icon=` URL, so the provider keeps its logo after the import.
- **Clean list** — mainland-China-only providers, providers that need a payment card for their free tier, and providers with nothing actionable at all (no endpoint to add and no website or key page to open) are left out (see `src/filters.ts`).
- **Verified keyless detection** — providers that genuinely work with no API key are tagged `No Key Needed` (OVHcloud AI Endpoints and Kilo Code, each verified against its live endpoint with a real keyless completion). Providers whose sources still advertise keyless access but whose live API now refuses it (LLM7.io) are correctly marked as needing a key.
- **Smart details** — keeps live status (`Operational` / `Degraded` / `Offline`) and flags endpoints that cannot be imported directly (for example a `{account_id}` placeholder or a web-chat-only service).
- **Caching** — the merged dataset is cached in memory for 1 hour; the **Refresh** button forces a fresh fetch. If both sources fail, the last good cache is shown with a warning.
- **Minimalist UI** — instant search by provider or model, filter pills (`All`, `No Key Needed`, `Available`, `Added`), copyable base URLs, expandable model chips, light/dark theme via Magpie's `--magpie-*` tokens, and loading/empty/error states.
- **Get Key** — opens the provider's key page in your default browser through the host's OS launcher.
- **Add to Magpie** — opens Magpie's native import dialog with `magpie://import?name=…&chat=…&models=…` (plus `keys`, `website`, `id`, `icon`; Gemini-native endpoints use Magpie's `gemini=` parameter). Nothing is saved until you confirm in Magpie.
- **Added badge** — cross-checks `providers:list` through Magpie's page bridge and marks providers already present in Magpie. Re-checked when you return to the tab.

## Requirements

- Magpie with page-plugin service support (see `engines.magpie`: `>=0.1.1340`). Works in the desktop app and `magpie web`.
- For development/tests: [Bun](https://bun.sh). Magpie's plugin host already runs on Bun, so no extra runtime is needed for installation.

## Installation

### From a local folder

1. Open Magpie → **Plugins** → **Add a plugin**.
2. Give it the path to this folder (the folder containing `package.json`), for example `C:\Users\you\Downloads\magpie-free-llm-apis`.
3. Turn the plugin on under **Plugins → Installed** if it is not on already.
4. A **Free APIs** tab appears in the sidebar under **Plugins**.

Or from the command line:

```sh
magpie plugin add ./magpie-free-llm-apis
```

### From GitHub

1. In Magpie, open **Plugins → Add a plugin** and enter:

   ```text
   github:ZakariaPC/magpie-free-llm-apis
   ```

   Or with the CLI:

   ```sh
   magpie plugin add github:ZakariaPC/magpie-free-llm-apis
   ```

2. Open the plugin's row in **Plugins → Installed** and turn **Automatic updates** on so Magpie keeps it up to date from the repository. With the CLI:

   ```sh
   magpie plugin autoupdate magpie-free-llm-apis on
   ```

   (Non-community git plugins wait for you to press Update by default; the switch lets them update themselves.)

> The plugin is installed directly from the folder or repository; there is no build step and no `node_modules`.

## Usage

- **Search** — type part of a provider name, model id or URL.
- **Filters** — `All`, `No Key Needed` (keyless providers), `Available` (operational or no reported status), `Added` (already in Magpie).
- **Get Key** — opens the provider's key page in your default browser through the host's OS launcher. If the browser cannot be opened, the link is copied to the clipboard instead. (The browser opened is on the machine running the Magpie host; in a remotely hosted `magpie web` setup that is the server machine.)
- **Add to Magpie** — opens Magpie's import dialog. Paste your API key (or leave it blank and paste it in Magpie) and confirm. For `No Key Needed` providers, leave the key field empty and just press **Add**: Magpie then sends no `Authorization` header at all, which is what these endpoints require (they refuse a dummy key, and the import link carries no `key=` value for that reason). For providers whose source base URL is not usable as an OpenAI-compatible chat endpoint (missing URL, `{account_id}` placeholder, or explicitly non-OpenAI-compatible), the button is disabled and a short reason is shown.
- **Refresh** — bypasses the 1-hour cache and re-fetches both repositories.

## Architecture

| Path | Purpose |
| --- | --- |
| `index.ts` | Host entry (`export default { id, server }`) loaded by Magpie's Bun plugin host. Starts the page's local service. |
| `src/server.ts` | Local HTTP service on `127.0.0.1:3498` (option `port`), guarded by a per-start token and Host/Origin checks. Serves the UI and `/api/providers`, `/api/open`, `/api/import`, `/healthz`. |
| `src/sources.ts` | Fetches and parses both repositories (JSON + README tables) and normalizes providers, including each provider's OpenAI-compatible endpoint. |
| `src/merge.ts` | Deduplication, field merging, keyless detection, importability checks, preferred base URL. |
| `src/filters.ts` | The rules that drop mainland-China-only providers and providers that need a payment card for their free tier. |
| `src/icons.ts` | Each provider's brand domain and its favicon URL (shown in the UI, handed to Magpie as `icon=`). |
| `src/dataset.ts` | Parallel fetch with timeout, graceful degradation, stale-cache fallback, 1-hour TTL, in-flight coalescing. |
| `src/import-link.ts` | Builds the `magpie://import` link from a provider. |
| `src/open.ts` | Opens `https://` URLs and the `magpie://` scheme with the OS default handler (no shell). |
| `page/` | Launcher page Magpie sandboxes: reads theme/language/tokens/port through `_magpie/bridge.js` and navigates the frame to the local service. `page/icon.svg` is the sidebar's mark: a transparent monochrome outline, as Magpie's own sidebar icons are. |
| `ui/` | The actual interface served by the local service, using relative URLs so it also works through `magpie web`. |

Why a local service: Magpie plugin pages run in a sandboxed frame with `connect-src 'none'` and no network access. The Bun host does the network fetching and opens external URLs, while the page talks to it on loopback. `magpie.page.service` lets `magpie web` proxy the same service through Magpie's own address.

### Data sources

- `https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json`
- `https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/README.md` (the OpenAI-compatible base URLs)
- `https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/status.json`
- `https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/README.md`

No API keys, accounts or sign-ins are read. The only declared page permission is `providers:list`, which returns provider ids and names so the **Added** badge can be shown.

### What is left out

`src/filters.ts` keeps three rules in one place, so it is easy to see what is dropped:

- **Mainland-China-only** — a provider whose source lists its country as `CN`, whose endpoints are on a `.cn` domain, or whose notes say the access is China-only (`China only`, `Chinese phone`, `real-name verification`, `实名认证`, `mainland China`). `Z AI` / `Zhipu` / `BigModel` are always left out, since their free GLM API is the mainland tier.
- **Payment card required** — a provider whose `Credit Card?` column says `Yes` / `Required` / `Card required` / `💳`, or whose notes say a card has to be added or verified (`requires verifying a payment card`, `after a card check`, `credit card required`, `card on file`, `debit card`, `billing required`). The negative forms (`no credit card`, `no card required`, `without a credit card`) are not read as a requirement.
- **Nothing actionable** — a provider with no usable public API endpoint *and* no website or key page (`Cline`, `Perch AI`): its card could neither be added nor opened, so it is dropped entirely. A provider with a real site but an unusable endpoint (Cloudflare's `{account_id}` placeholder) stays, since its key page is reachable.

`src/merge.ts` keeps the keyless detection honest: the endpoints verified against their live API (`api.kilo.ai`, `oai.endpoints.kepler.ai.cloud.ovh.net` keyless; `api.llm7.io` now requiring a key) decide over whatever the sources' notes say.

## Development and testing

```sh
bun test
```

The test suite covers real fixture samples from both repositories, normalization and deduplication, keyless detection, import links, graceful fallback when one or both sources fail, cache TTL/refresh behavior, the local service's token/API/import endpoints, and the package manifest/page asset rules (no inline scripts, no top-level `await` in classic scripts, relative URLs).

To preview the service outside Magpie:

```sh
bun run serve.ts
# http://127.0.0.1:3498/
```

## License

MIT
