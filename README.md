# magpie-free-llm-apis

Repository: **https://github.com/ZakariaPC/magpie-free-llm-apis**

A **Magpie Page Plugin (with a Bun host)** that adds a **Free APIs** tab to Magpie's sidebar. It fetches, merges and deduplicates free LLM API providers from three live sources plus a local curated file, so you can browse them inside Magpie, open a provider's key page in your default browser, and start Magpie's native provider import flow prefilled with the provider's name, base URL and models.

## What it does

- **Tri-source, live data** — fetches `mnfst/awesome-free-llm-apis` (`data.json` + its README), `open-free-llm-api/awesome-freellm-apis` (`status.json` + `README.md`) and `pacocartones/free-llm-api-hub` (`freellmapihub.com/api/v1/providers.json`, with its GitHub fallback) in parallel with a timeout and graceful degradation: if any single source fails, the rest still load.
- **Merged, deduplicated providers** — matches providers by normalized base URL, canonical name/aliases and normalized domain, combining richer model lists from one source with live status, rate limits and key pages from the other.
- **OpenAI-compatible endpoints preferred** — when a source lists a native endpoint *and* an OpenAI-compatible one (Cohere, Gemini, Cloudflare Workers AI), the compatible one is used, so the provider can be added to Magpie directly.
- **Provider logos** — each card shows the provider's own favicon, and `Add to Magpie` hands Magpie an `icon=` URL, so the provider keeps its logo after the import.
- **Clean list, honest badges** — mainland-China-only providers, providers that need a payment card for their free tier, and providers with nothing actionable at all (no endpoint to add and no website or key page to open) are left out (see `src/filters.ts`). What stays is annotated: `Trial` for one-time credit offers, `Card?` when the sources do not say whether a card is needed, and `Phone` when signup needs a (non-China) phone number.
- **Verified keyless detection** — providers that genuinely work with no API key are tagged `No Key Needed` (OVHcloud AI Endpoints and Kilo Code, each verified against its live endpoint with a real keyless completion). Providers whose sources still advertise keyless access but whose live API now refuses it (LLM7.io) are correctly marked as needing a key.
- **International remaps** — a listing that only points at a mainland-China endpoint of a vendor with a verified international platform is remapped onto it (`src/remap.ts`): Z.ai listings on `open.bigmodel.cn` become `api.z.ai` (email/Google/GitHub login, no card), with the free Flash models verified against the international pricing page. Vendors without a verified international free tier (ModelScope, SiliconFlow's `.cn` platform) stay excluded.
- **Curated local providers** — `data/extra-providers.json` is loaded straight from disk by the host (no network request) and merged beside the live sources, keeping its manual notes. Seeded with **xKiro** (500K free tokens/day, doubling after Telegram verification).
- **Caching** — the merged dataset is cached in memory for 1 hour; the **Refresh** button forces a fresh fetch. If both sources fail, the last good cache is shown with a warning.
- **Minimalist UI** — instant search by provider or model, a `Providers` / `Models` view toggle, filter pills (`All`, `No Key Needed`, `Added`), copyable base URLs, expandable model chips, light/dark theme via Magpie's `--magpie-*` tokens, and loading/empty/error states.
- **Get Key** — opens the provider's key page in your default browser through the host's OS launcher. When a source lists no dedicated key page, the provider's docs/signup URL (then its website) is used as the fallback, so an addable card always has a working HTTPS key/signup link; the `magpie://import` link always carries `keys=<encoded URL>` when no `key=` is prefilled.
- **Add to Magpie** — opens Magpie's native import dialog with `magpie://import?name=…&chat=…&models=…` (plus `keys`, `website`, `id`, `icon`; Gemini-native endpoints use Magpie's `gemini=` parameter). Nothing is saved until you confirm in Magpie.
- **Added detection without destructive Replace** — cross-checks `providers:list` through Magpie's page bridge and marks providers already present in Magpie. Matching checks canonical id (slug), normalized base URL when the host exposes one (origin + trimmed path, case/trailing-slash insensitive), and canonical name/aliases. For an already-added provider the primary action becomes a safe **Added** status with an inline note pointing to Magpie's **Providers → Add another key** flow; a secondary **Add as copy** action generates a `magpie://import` link with a unique unused id and name (`<id>-2`, `<name> 2`, then `-3`, …) so importing creates a separate entry instead of replacing the existing provider and its keys. Magpie's current `providers:list` read returns ids and names only (no base URL); the page reports that limit instead of pretending a URL comparison ran.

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
- **Filters** — `All`, `No Key Needed` (keyless providers), `Added` (already in Magpie).
- **Get Key** — opens the provider's key page in your default browser through the host's OS launcher. If the browser cannot be opened, the link is copied to the clipboard instead. (The browser opened is on the machine running the Magpie host; in a remotely hosted `magpie web` setup that is the server machine.)
- **Add to Magpie** — opens Magpie's import dialog. Paste your API key (or leave it blank and paste it in Magpie) and confirm. For `No Key Needed` providers, leave the key field empty and just press **Add**: Magpie then sends no `Authorization` header at all, which is what these endpoints require (they refuse a dummy key, and the import link carries no `key=` value for that reason). For providers whose source base URL is not usable as an OpenAI-compatible chat endpoint (missing URL, `{account_id}` placeholder, or explicitly non-OpenAI-compatible), the button is disabled and a short reason is shown.
- **Already added** — the primary action is replaced with a safe **Added** status (it never opens a Replace import), and the inline note says to open the provider in Magpie's Providers editor and click **Add another key** to keep existing keys. **Add as copy** is available beside it and imports a separate provider entry with a fresh id and display name (`-2`, `-3`, …); the host refuses a direct import for a provider already present (HTTP 409). The page also shows what the `providers:list` host API actually returned (Magpie currently exposes ids and names only, not base URLs).
- **Refresh** — bypasses the 1-hour cache and re-fetches both repositories.

## Architecture

| Path | Purpose |
| --- | --- |
| `index.ts` | Host entry (`export default { id, server }`) loaded by Magpie's Bun plugin host. Starts the page's local service. |
| `src/server.ts` | Local HTTP service on `127.0.0.1:3498` (option `port`), guarded by a per-start token and Host/Origin checks. Serves the UI and `/api/providers`, `/api/open`, `/api/import`, `/healthz`. |
| `src/sources.ts` | Fetches and parses the three repositories (JSON + README tables) and normalizes providers, including each provider's OpenAI-compatible endpoint. |
| `src/merge.ts` | Deduplication, field merging, keyless detection, importability checks, preferred base URL. |
| `src/filters.ts` | The rules that drop mainland-China-only providers and providers that need a payment card for their free tier, and resolve the tristate card flag. |
| `src/remap.ts` | Remaps mainland listings onto verified international platforms (Z.ai). |
| `src/extra.ts` | Loads `data/extra-providers.json`, the local curated provider file. |
| `src/icons.ts` | Each provider's brand domain and its favicon URL (shown in the UI, handed to Magpie as `icon=`). |
| `src/dataset.ts` | Parallel fetch with timeout, graceful degradation, stale-cache fallback, 1-hour TTL, in-flight coalescing. |
| `src/import-link.ts` | Builds the `magpie://import` link from a provider (including `keys=` and copy id/name overrides). |
| `src/installed.ts` | Matches already-added providers by canonical id, normalized base URL and name, and generates unique `-2`, `-3` copy identities. |
| `src/open.ts` | Opens `https://` URLs and the `magpie://` scheme with the OS default handler (no shell). |
| `page/` | Launcher page Magpie sandboxes: reads theme/language/tokens/port through `_magpie/bridge.js` and navigates the frame to the local service. `page/icon.svg` is the sidebar's mark: a transparent monochrome outline, as Magpie's own sidebar icons are. |
| `ui/` | The actual interface served by the local service, using relative URLs so it also works through `magpie web`. |

Why a local service: Magpie plugin pages run in a sandboxed frame with `connect-src 'none'` and no network access. The Bun host does the network fetching and opens external URLs, while the page talks to it on loopback. `magpie.page.service` lets `magpie web` proxy the same service through Magpie's own address.

### Data sources

- `https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/data.json`
- `https://raw.githubusercontent.com/mnfst/awesome-free-llm-apis/main/README.md` (the OpenAI-compatible base URLs)
- `https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/status.json`
- `https://raw.githubusercontent.com/open-free-llm-api/awesome-freellm-apis/main/README.md`
- `https://freellmapihub.com/api/v1/providers.json` (fallback: `https://raw.githubusercontent.com/pacocartones/free-llm-api-hub/main/data/providers.json`)
- `data/extra-providers.json` (local, curated — no network request)

No API keys, accounts or sign-ins are read. The only declared page permission is `providers:list`, which returns each provider's id, name and logo (no base URL, key or account), so the **Added** badge can be shown and the page can report exactly what the host API exposes.

### What is left out

`src/filters.ts` keeps three rules in one place, so it is easy to see what is dropped:

- **Mainland-China-only** — a provider whose endpoints are all on `.cn` domains (no usable international equivalent listed), or whose notes say the access is China-only (`China only`, `Chinese phone`, `real-name verification`, `实名认证`, `mainland China`). A vendor's country code or name never excludes on its own: Z.ai, SiliconFlow and the other China-founded vendors all have international platforms, and any entry that also lists a working international endpoint stays. Z.ai's `.cn` listings are remapped to its international platform (see above); ModelScope (real-name-verified Alibaba Cloud binding) and SiliconFlow's `.cn` platform (real-name authentication + Chinese phone) remain excluded.
- **Payment card required** — a provider whose tristate `card_required` is `true`, whose `Credit Card?` column says `Yes` / `Required` / `Card required` / `💳`, or whose notes say a card has to be added or verified (`requires verifying a payment card`, `after a card check`, `credit card required`, `card on file`, `debit card`, `billing required`). The negative forms (`no credit card`, `no card required`, `without a credit card`) are not read as a requirement. When nothing at all says either way, the provider stays with a subtle `Card?` badge instead of being guessed away.
- **Nothing actionable** — a provider with no usable public API endpoint *and* no website or key page (`Cline`, `Perch AI`): its card could neither be added nor opened, so it is dropped entirely. A provider with a real site but an unusable endpoint (Cloudflare's `{account_id}` placeholder) stays, since its key page is reachable.

`src/merge.ts` keeps the keyless detection honest: the endpoints verified against their live API (`api.kilo.ai`, `oai.endpoints.kepler.ai.cloud.ovh.net` keyless; `api.llm7.io` now requiring a key) decide over whatever the sources' notes say.

## Development and testing

```sh
bun test
```

The test suite covers real fixture samples from all three repositories plus the curated file, normalization and deduplication, keyless detection, `keys=`/key-page fallbacks, Added matching by id/base URL, copy-import ids, import links, graceful fallback when sources fail, cache TTL/refresh behavior, the local service's token/API/import endpoints, and the package manifest/page asset rules (no inline scripts, no top-level `await` in classic scripts, relative URLs).

To preview the service outside Magpie:

```sh
bun run serve.ts
# http://127.0.0.1:3498/
```

## License

MIT
