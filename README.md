# magpie-free-llm-apis

Repository: **https://github.com/ZakariaPC/magpie-free-llm-apis**

A **Magpie Page Plugin (with a Bun host)** that adds a **Free APIs** tab to Magpie's sidebar. It fetches, merges and deduplicates free LLM API providers from four live sources plus a local curated file, so you can browse them inside Magpie, open a provider's key page in your default browser, and start Magpie's native provider import flow prefilled with the provider's name, base URL and models.

## What it does

- **Four live sources, in parallel** — fetches `mnfst/awesome-free-llm-apis` (`data.json` + its README), `open-free-llm-api/awesome-freellm-apis` (`status.json` + `README.md`), `pacocartones/free-llm-api-hub` (`freellmapihub.com/api/v1/providers.json`, with its GitHub fallback) and `nejib1/Free-LLM` (`free-llm.com/catalog.json`, with its jsDelivr CDN fallback) with a timeout and graceful degradation: if any single source fails, the rest still load.
- **Free-LLM's rows are taken only when the catalog verified them** — a row is loaded only when its own `verified` flag is true, it is not a self-hosted `Local` app, it is OpenAI-compatible with a usable https endpoint, and it lists at least one chat model (embedding, rerank and image-only rows are skipped). The catalog's key page points at its own site rather than the provider's, so it is not used: the key link falls back to the provider's own website. What it adds to a provider another list already covers is additive (the `free-llm` tag and extra model ids); its sign-up flags never relabel a card another list introduced.
- **Merged, deduplicated providers** — matches providers by normalized base URL, canonical name/aliases and normalized domain, combining richer model lists from one source with live status, rate limits and key pages from the other.
- **OpenAI-compatible endpoints preferred** — when a source lists a native endpoint *and* an OpenAI-compatible one (Cohere, Gemini, Cloudflare Workers AI), the compatible one is used, so the provider can be added to Magpie directly.
- **Provider logos** — each card shows the provider's own favicon, and `Add to Magpie` hands Magpie an `icon=` URL, so the provider keeps its logo after the import.
- **Clean list, honest badges** — mainland-China-only providers, providers that need a payment card for their free tier, providers whose free tier a live check found dead, and providers with nothing actionable at all (no endpoint to add and no website or key page to open) are left out (see `src/filters.ts`). What stays is annotated: `Trial` for one-time credit offers, `Card?` when the sources do not say whether a card is needed, and `Phone` when signup needs a (non-China) phone number.
- **Dead free tiers are retired with a reason** — `src/verified.ts` records what a live check (docs, API or sign-up page, 2026-12-18) found, keyed by endpoint host rather than vendor name, and the filters drop the provider with that exact reason and source: Mistral AI (free mode answers HTTP 402 / code 2314 until pay-as-you-go is enabled), Ollama Cloud (pay per token only), Chutes.ai (prepaid credits only), Glhf.chat (Cloudflare 526; now Synthetic, paid plans only), Grok (xAI) (no free API tier documented) and LLM7.io (all 88 models priced; keyless calls 401). The same list also retires paid-only endpoints before a list rediscovers them (Arli AI, IteraCompute, Hetzner Inference API) and listings whose endpoint has no chat route (Friendli's listed URL, NLP Cloud, Inola's `/v1/infer`). Moark (Gitee AI), Volcengine Ark, iFlytek Spark and Baichuan are excluded as mainland-only: Moark's login only accepts a +86 mobile number, and the others require real-name verification. Every exclusion is reported in `/api/providers` (`excluded` / `filtered`) with its rule, reason, evidence and check date.
- **Wind-down warning for a free tier with an end date** — Inception (Mercury) stays listed with a prominent amber banner above its notes, an `Ends 12/28` badge and the date in its notes ("Mercury API wind-down: fully available through December 28, 2026; after that date API requests stop being served"). Once the date has passed the provider retires itself on the next load.
- **Verified keyless detection** — providers that genuinely work with no API key are tagged `No Key Needed` (OVHcloud AI Endpoints, Kilo Code and GrexLabs, each verified against its live endpoint with a real keyless completion). Providers whose sources still advertise keyless access but whose live API now refuses it (LLM7.io) are correctly marked as needing a key (and retired).
- **International remaps** — a listing that only points at a mainland-China endpoint of a vendor with a verified international platform is remapped onto it (`src/remap.ts`): Z.ai listings on `open.bigmodel.cn` become `api.z.ai` (email/Google/GitHub login, no card), with the free Flash models verified against the international pricing page. Vendors without a verified international free tier (ModelScope, SiliconFlow's `.cn` platform) stay excluded.
- **Curated local providers** — `data/extra-providers.json` is loaded straight from disk by the host (no network request) and merged beside the live sources, keeping its manual notes and winning over them for the same provider. Entries may set `cardRequired` / `phoneRequired` (true or false) to settle the `Card?` / `Phone` badges where the lists are silent. Seeded with **xKiro** (500K free tokens/day, no card for the Free plan — its deals page says so, so it carries no `Card?` badge; the $5 Telegram-verification credit promo ended Nov 22, 2026), **Plugsky** (free $0 plan, no card, 6-digit email verification; `plugsky-micro` and `plugsky-lite`), **AI Horde** (key value `0000000000` or a free account key), **GrexLabs** (`:free` models answer with no key at all) and **VLM Run Gateway** (anonymous tier limited to `qwen/qwen3.5-0.8b`).
- **Caching** — the merged dataset is cached in memory for 1 hour; the **Refresh** button forces a fresh fetch. If every source fails, the last good cache is shown with a warning.
- **Minimalist UI** — instant search by provider or model, a `Providers` / `Models` view toggle, filter pills (`All`, `No Key Needed`, `Added`), source tags on every card and every models-view row, copyable base URLs, expandable model chips, light/dark theme via Magpie's `--magpie-*` tokens, and loading/empty/error states.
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
- **Refresh** — bypasses the 1-hour cache and re-fetches all four sources.

## Architecture

| Path | Purpose |
| --- | --- |
| `index.ts` | Host entry (`export default { id, server }`) loaded by Magpie's Bun plugin host. Starts the page's local service. |
| `src/server.ts` | Local HTTP service on `127.0.0.1:3498` (option `port`), guarded by a per-start token and Host/Origin checks. Serves the UI and `/api/providers`, `/api/open`, `/api/import`, `/healthz`. |
| `src/sources.ts` | Fetches and parses the four repositories (JSON + README tables) and normalizes providers, including each provider's OpenAI-compatible endpoint. |
| `src/merge.ts` | Deduplication, field merging, keyless detection, importability checks, preferred base URL, the wind-down note. |
| `src/verified.ts` | What live checks found (docs, API or sign-up page, 2026-12-18): dead free tiers, mainland-only sign-ups, unusable endpoints, each keyed by endpoint host with its reason and source, and the Mercury wind-down with its end date. |
| `src/filters.ts` | The rules that drop mainland-China-only providers, providers that need a payment card for their free tier, providers retired by a live check, and providers with nothing actionable; resolves the tristate card flag and reports every exclusion with its reason. |
| `src/remap.ts` | Remaps mainland listings onto verified international platforms (Z.ai). |
| `src/extra.ts` | Loads `data/extra-providers.json`, the local curated provider file (including its optional `cardRequired` / `phoneRequired` flags). |
| `src/icons.ts` | Each provider's brand domain and its favicon URL (shown in the UI, handed to Magpie as `icon=`). |
| `src/dataset.ts` | Parallel fetch with timeout, graceful degradation, stale-cache fallback, 1-hour TTL, in-flight coalescing, and the two-pass merge that keeps Free-LLM's additions additive. |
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
- `https://free-llm.com/catalog.json` (fallback: `https://cdn.jsdelivr.net/gh/nejib1/Free-LLM@main/data/providers.json`)
- `data/extra-providers.json` (local, curated — no network request)

No API keys, accounts or sign-ins are read. The only declared page permission is `providers:list`, which returns each provider's id, name and logo (no base URL, key or account), so the **Added** badge can be shown and the page can report exactly what the host API exposes.

### What is left out

`src/filters.ts` keeps the rules in one place, and `src/verified.ts` holds what live checks found, so it is easy to see what is dropped and why. Every provider left out is listed in `/api/providers` under `excluded` with its rule, a one-sentence reason, and (for live checks) the evidence URL and check date.

- **Retired by a live check** — keyed by endpoint host, never by vendor name. Mistral AI (`api.mistral.ai`: HTTP 402 / code 2314, "You need a subscription to access this API", until pay-as-you-go is enabled), Ollama Cloud (pay per token only), Chutes.ai (prepaid credits only), Glhf.chat (Cloudflare 526; now Synthetic, paid plans only), Grok (xAI) (no free API tier documented) and LLM7.io (all 88 models priced; keyless calls 401). Also retired before a list rediscovers them: Arli AI, IteraCompute and Hetzner Inference API (paid only). A free tier with an announced end date (Inception / Mercury, through December 28, 2026) stays listed with a warning and retires itself once the date has passed.
- **Mainland-China-only** — a provider whose endpoints are all on `.cn` domains (no usable international equivalent listed), or whose notes say the access is China-only (`China only`, `Chinese phone`, `real-name verification`, `实名认证`, `mainland China`). A vendor's country code or name never excludes on its own: Z.ai, SiliconFlow and the other China-founded vendors all have international platforms, and any entry that also lists a working international endpoint stays. Z.ai's `.cn` listings are remapped to its international platform (see above); ModelScope (real-name-verified Alibaba Cloud binding) and SiliconFlow's `.cn` platform (real-name authentication + Chinese phone) remain excluded. Live checks add Moark (Gitee AI): its login phone field is prefixed `+86` and only accepts a mainland mobile number; Volcengine Ark, iFlytek Spark and Baichuan: their platforms require real-name verification; AMD Radeon Cloud (`.cn`).
- **Payment card required** — a provider whose tristate `card_required` is `true`, whose `Credit Card?` column says `Yes` / `Required` / `Card required` / `💳`, or whose notes say a card has to be added or verified (`requires verifying a payment card`, `after a card check`, `credit card required`, `card on file`, `debit card`, `billing required`). The negative forms (`no credit card`, `no card required`, `without a credit card`) are not read as a requirement. When nothing at all says either way, the provider stays with a subtle `Card?` badge instead of being guessed away. A curated entry with `cardRequired: false` (xKiro, Plugsky) clears the badge.
- **Nothing actionable** — a provider with no usable public API endpoint *and* no website or key page (`Cline`, `Perch AI`), or whose endpoint has no chat route at all (Friendli's listed URL, NLP Cloud, Inola's `/v1/infer`): its card could neither be added nor opened, so it is dropped entirely. A provider with a real site but an unusable endpoint (Cloudflare's `{account_id}` placeholder) stays, since its key page is reachable.

`src/merge.ts` keeps the keyless detection honest: the endpoints verified against their live API (`api.kilo.ai`, `oai.endpoints.kepler.ai.cloud.ovh.net`, `www.grexlabs.in` keyless; `api.llm7.io` now requiring a key) decide over whatever the sources' notes say.

## Development and testing

```sh
bun test
```

The test suite covers real fixture samples from all four repositories plus the curated file, normalization and deduplication, the Free-LLM row rules and its CDN fallback, dead-tier retirements and their reasons, the Mercury wind-down before and after its end date, Moark / Volcengine / iFlytek / Baichuan China-only evidence, broken-endpoint exclusions, xKiro's card flag and Plugsky's curated entry, keyless detection, `keys=`/key-page fallbacks, Added matching by id/base URL, copy-import ids, import links, graceful fallback when sources fail, cache TTL/refresh behavior, the local service's token/API/import endpoints, and the package manifest/page asset rules (no inline scripts, no top-level `await` in classic scripts, relative URLs).

A live check against today's data (network required; not part of the default run) proves all four sources load, none of the retired tiers is listed, every addable provider has a reachable https key page with `keys=` in its link (0 missing), and both Free-LLM URLs serve the same catalog:

```sh
FREE_APIS_LIVE=1 bun test test/live.test.ts
```

To preview the service outside Magpie:

```sh
bun run serve.ts
# http://127.0.0.1:3498/
```

## License

MIT
