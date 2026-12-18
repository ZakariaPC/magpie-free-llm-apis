(() => {
  "use strict";

  const meta = (name) =>
    document.querySelector('meta[name="free-apis-' + name + '"]')?.getAttribute("content") || "";
  const TOKEN = meta("token");
  const $ = (id) => document.getElementById(id);

  const state = {
    providers: [],
    installed: [],
    installedIds: new Set(),
    installedNames: new Set(),
    installedBaseUrls: new Map(),
    hostApi: {
      available: false,
      hasBaseUrls: false,
      read: "providers:list",
      fields: [],
      error: "",
    },
    query: "",
    filter: "all",
    view: "providers",
    expanded: new Set(),
    loading: true,
    refreshing: false,
    error: "",
    warnings: [],
    updatedAt: "",
    stale: false,
    addedBusy: new Set(),
    toastTimer: null,
  };

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function normalizeKey(value) {
    return String(value || "")
      .toLowerCase()
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim();
  }

  function canonicalId(value) {
    const slug = normalizeKey(value)
      .replace(/\s+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64);
    return slug || "provider";
  }

  /**
   * A base URL normalized the way src/installed.ts does: origin plus path,
   * with trailing slashes and case ignored.
   */
  function comparableBaseUrl(value) {
    const raw = String(value || "").trim();
    if (!raw) return "";
    try {
      const url = new URL(raw);
      if (url.protocol !== "https:" && url.protocol !== "http:") return "";
      if (url.username || url.password) return "";
      const path = url.pathname.replace(/\/+$/, "").toLowerCase();
      return url.origin.toLowerCase() + path;
    } catch {
      return "";
    }
  }

  function installedBaseUrl(item) {
    if (!item || typeof item !== "object") return "";
    const api = item.api;
    const endpoints = item.endpoints;
    const values = [
      item.baseUrl,
      item.baseURL,
      item.base_url,
      item.chat,
      typeof api === "string" ? api : api && typeof api === "object" ? api.chat : "",
      endpoints && typeof endpoints === "object" ? endpoints.chat || endpoints.openai : "",
    ];
    for (const value of values) {
      if (typeof value === "string" && value.trim()) return value.trim().slice(0, 500);
    }
    return "";
  }

  function normalizeInstalledList(list) {
    const out = [];
    for (const item of Array.isArray(list) ? list : []) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const id = typeof item.id === "string" ? item.id.trim().slice(0, 100) : "";
      const name = typeof item.name === "string" ? item.name.trim().slice(0, 120) : "";
      if (!id && !name) continue;
      out.push({ id, name, baseUrl: installedBaseUrl(item) });
      if (out.length >= 5000) break;
    }
    return out;
  }

  function providerKeys(provider) {
    const keys = new Set();
    const values = [provider.id, provider.name, ...(Array.isArray(provider.aliases) ? provider.aliases : [])];
    for (const value of values) {
      const key = normalizeKey(value);
      if (key) keys.add(key);
    }
    return keys;
  }

  function readInstalledList(list) {
    const rawItems = Array.isArray(list) ? list.filter((item) => item && typeof item === "object") : [];
    const fields = new Set();
    for (const item of rawItems.slice(0, 20)) {
      for (const key of Object.keys(item)) {
        if (key !== "icon") fields.add(key);
      }
    }
    const items = normalizeInstalledList(rawItems);
    const ids = new Set();
    const names = new Set();
    const bases = new Map();
    for (const item of items) {
      if (item.id) {
        const canonical = canonicalId(item.id);
        if (canonical) ids.add(canonical);
        const named = normalizeKey(item.id);
        if (named) names.add(named);
      }
      if (item.name) {
        const named = normalizeKey(item.name);
        if (named) names.add(named);
      }
      const base = comparableBaseUrl(item.baseUrl);
      if (base && !bases.has(base)) bases.set(base, item);
    }
    state.installed = items;
    state.installedIds = ids;
    state.installedNames = names;
    state.installedBaseUrls = bases;
    state.hostApi = {
      available: true,
      hasBaseUrls: bases.size > 0,
      read: "providers:list",
      fields: [...fields].sort(),
      error: "",
    };
  }

  /**
   * How Magpie already has this provider: normalized base URL first, then
   * canonical id (slug), then canonical name/alias. The base URL comparison
   * runs whenever the host's providers:list includes one; Magpie's current
   * page read gives ids and names only, which the page reports plainly.
   */
  function matchInstalled(provider) {
    if (!state.installed.length) return null;
    const wantedBases = [comparableBaseUrl(provider.baseUrl), comparableBaseUrl(provider.openAiBaseUrl)].filter(Boolean);
    for (const base of wantedBases) {
      const item = state.installedBaseUrls.get(base);
      if (item) return { kind: "baseUrl", item };
    }
    const wantedId = canonicalId(provider.id || provider.name);
    if (wantedId && state.installedIds.has(wantedId)) {
      return { kind: "id", item: state.installed.find((item) => canonicalId(item.id) === wantedId) || null };
    }
    for (const key of providerKeys(provider)) {
      if (state.installedNames.has(key)) {
        return { kind: "name", item: state.installed.find((item) => normalizeKey(item.name) === key || normalizeKey(item.id) === key) || null };
      }
    }
    return null;
  }

  function isAdded(provider) {
    return Boolean(matchInstalled(provider));
  }

  function matchesQuery(provider, query) {
    if (!query) return true;
    const parts = [
      provider.name,
      provider.id,
      provider.baseUrl,
      provider.notes,
      ...(Array.isArray(provider.models) ? provider.models : []),
      ...(Array.isArray(provider.aliases) ? provider.aliases : []),
    ];
    const haystack = parts.join(" ").toLowerCase();
    return query
      .split(/\s+/)
      .filter(Boolean)
      .every((token) => haystack.includes(token));
  }

  function filteredProviders() {
    const query = state.query.trim().toLowerCase();
    return state.providers.filter((provider) => {
      if (state.filter === "nokey" && provider.requiresKey) return false;
      if (state.filter === "added" && !isAdded(provider)) return false;
      return matchesQuery(provider, query);
    });
  }

  function counts() {
    return {
      all: state.providers.length,
      nokey: state.providers.filter((provider) => !provider.requiresKey).length,
      added: state.providers.filter(isAdded).length,
    };
  }

  function statusClass(status) {
    const value = String(status || "").toLowerCase();
    if (/operational|available|online|\bok\b|\bup\b/.test(value)) return "ok";
    if (/degraded|slow|partial/.test(value)) return "warn";
    if (/offline|down|outage|error/.test(value)) return "bad";
    return "unknown";
  }

  const SOURCE_LABELS = {
    mnfst: "mnfst",
    "open-free-llm-api": "freellm",
    "free-llm-api-hub": "api hub",
    "free-llm": "free-llm",
    custom: "curated",
  };

  const SOURCE_TITLES = {
    mnfst: "awesome-free-llm-apis (mnfst)",
    "open-free-llm-api": "awesome-freellm-apis",
    "free-llm-api-hub": "free-llm-api-hub",
    "free-llm": "nejib1/Free-LLM (free-llm.com catalog)",
    custom: "Curated locally (data/extra-providers.json)",
  };

  /** Shared by the provider cards and the models view rows. */
  function renderSourceTags(provider) {
    const sources = el("div", "source-tags");
    for (const source of Array.isArray(provider.sources) ? provider.sources : []) {
      const tag = el("span", "source-tag", SOURCE_LABELS[source] || source);
      tag.title = SOURCE_TITLES[source] || source;
      sources.appendChild(tag);
    }
    return sources;
  }

  /** Whole days until a YYYY-MM-DD date; negative once it has passed. */
  function daysUntil(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
    if (!match) return 0;
    const start = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
    const today = new Date();
    const now = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
    return Math.round((start - now) / 86400000);
  }

  function longDate(date) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(date || ""));
    if (!match) return String(date);
    return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]))).toLocaleDateString("en-US", {
      year: "numeric",
      month: "long",
      day: "numeric",
    });
  }

  /**
   * The warning for a free tier with an announced end date. It stands on
   * its own line above the notes, which are folded to two lines, so the
   * one thing a reader must know is never the part that gets cut off.
   */
  function renderEndingNotice(provider) {
    if (!provider.endsOn) return null;
    const days = daysUntil(provider.endsOn);
    let when;
    if (days > 1) when = "This free tier ends " + longDate(provider.endsOn) + " — " + days + " days left.";
    else if (days === 1) when = "This free tier ends tomorrow, " + longDate(provider.endsOn) + ".";
    else if (days === 0) when = "Today is the last day of this free tier (" + longDate(provider.endsOn) + ").";
    else when = "This free tier ended on " + longDate(provider.endsOn) + ".";

    const box = el("div", "ending-note");
    box.setAttribute("role", "status");
    const mark = el("span", "ending-mark");
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = "!";
    box.appendChild(mark);
    box.appendChild(el("span", "ending-text", when + " Plan a move to another provider before then."));
    box.title = box.textContent;
    return box;
  }

  /**
   * The small notes that keep an entry honest without hiding it: an
   * unconfirmed card requirement (only matters when a signup exists), a
   * phone-verification step, trial/one-time credit offers that are not
   * ongoing free tiers, and a free tier with an announced end date.
   */
  function renderCaveats(provider) {
    const frag = document.createDocumentFragment();
    if (provider.cardRequired === null && provider.requiresKey) {
      const badge = el("span", "badge badge-card", "Card?");
      badge.title = "Whether a payment card is needed is unconfirmed — check the provider's signup page";
      frag.appendChild(badge);
    }
    if (provider.phoneRequired === true) {
      const badge = el("span", "badge badge-phone", "Phone");
      badge.title = "Signing up requires a (non-China) phone number";
      frag.appendChild(badge);
    }
    if (provider.category === "trial") {
      const badge = el("span", "badge badge-trial", "Trial");
      badge.title = "One-time free credit, not an ongoing free tier";
      frag.appendChild(badge);
    }
    if (provider.endsOn) {
      const parts = String(provider.endsOn).split("-");
      const badge = el("span", "badge badge-expiring", "Ends " + (parts.length === 3 ? parts[1] + "/" + parts[2] : provider.endsOn));
      badge.title = "This free tier has an announced end date: " + longDate(provider.endsOn);
      frag.appendChild(badge);
    }
    return frag;
  }

  /**
   * The provider's mark: its own favicon, with a letter behind it so the
   * row never shows a broken picture.
   */
  function renderIcon(provider) {
    const box = el("span", "provider-icon");
    const letter = el("span", "provider-icon-letter", (provider.name || "?").trim().charAt(0).toUpperCase());
    box.appendChild(letter);
    const src = typeof provider.iconUrl === "string" ? provider.iconUrl : "";
    if (!src) {
      box.classList.add("is-letter");
      return box;
    }
    const img = el("img");
    img.alt = "";
    img.loading = "lazy";
    img.decoding = "async";
    img.width = 28;
    img.height = 28;
    img.setAttribute("aria-hidden", "true");
    img.addEventListener("load", () => box.classList.add("has-image"));
    // The favicon service throttles a burst of asks; one quiet retry
    // before the letter keeps most marks on the page.
    let retried = false;
    img.addEventListener("error", () => {
      if (!retried) {
        retried = true;
        setTimeout(() => {
          if (img.isConnected) img.src = src;
        }, 1200);
        return;
      }
      img.remove();
      box.classList.add("is-letter");
    });
    img.src = src;
    box.appendChild(img);
    return box;
  }

  /**
   * Models view: the same filtered providers, regrouped by model id so the
   * user can see which free providers serve each model. No extra requests —
   * everything comes from the provider dataset already in memory. A query
   * that names models keeps only those groups; otherwise every model of the
   * providers the search selected is shown.
   */
  function modelGroups() {
    const query = state.query.trim().toLowerCase();
    const tokens = query.split(/\s+/).filter(Boolean);
    const matchesModel = (modelId) => tokens.every((token) => modelId.toLowerCase().includes(token));
    const filtered = filteredProviders();
    const hasModelMatch = tokens.length
      ? filtered.some((provider) =>
          (Array.isArray(provider.models) ? provider.models : []).some((modelId) => matchesModel(String(modelId))))
      : false;

    const groups = new Map();
    for (const provider of filtered) {
      for (const modelId of Array.isArray(provider.models) ? provider.models : []) {
        const id = String(modelId).trim();
        if (!id) continue;
        if (hasModelMatch && !matchesModel(id)) continue;
        const key = id.toLowerCase();
        let group = groups.get(key);
        if (!group) {
          group = { name: id, providers: [] };
          groups.set(key, group);
        }
        if (!group.providers.some((entry) => entry.id === provider.id)) group.providers.push(provider);
      }
    }
    for (const group of groups.values()) {
      group.providers.sort((a, b) => a.name.localeCompare(b.name));
    }
    return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  function showToast(message) {
    const toast = $("toast");
    if (!toast) return;
    toast.textContent = message;
    toast.hidden = false;
    // Force a frame so the transition plays when showing again.
    void toast.offsetWidth;
    toast.classList.add("show");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      toast.classList.remove("show");
      toast.hidden = true;
    }, 3800);
  }

  async function copyText(text, okMessage) {
    let ok = false;
    try {
      if (window.magpie && typeof window.magpie.copy === "function") {
        const result = await window.magpie.copy(text);
        if (result && typeof result === "object") ok = result.ok !== false;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      try {
        if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
          await navigator.clipboard.writeText(text);
          ok = true;
        }
      } catch {
        ok = false;
      }
    }
    if (!ok) {
      try {
        const area = document.createElement("textarea");
        area.value = text;
        area.setAttribute("readonly", "");
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        ok = document.execCommand("copy");
        area.remove();
      } catch {
        ok = false;
      }
    }
    showToast(ok ? okMessage || "Copied" : "Could not copy to clipboard");
    return ok;
  }

  async function fetchProviders(refresh) {
    const url = new URL("api/providers" + (refresh ? "?refresh=1" : ""), location.href);
    const res = await fetch(url.href, {
      headers: { "x-free-apis-token": TOKEN },
      cache: "no-store",
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || "Request failed (" + res.status + ")");
    }
    return data || {};
  }

  async function postJson(path, body) {
    const url = new URL(path, location.href);
    const res = await fetch(url.href, {
      method: "POST",
      headers: { "content-type": "application/json", "x-free-apis-token": TOKEN },
      body: JSON.stringify(body),
      cache: "no-store",
    });
    let data = null;
    try {
      data = await res.json();
    } catch {
      data = null;
    }
    if (!res.ok) {
      throw new Error((data && data.error) || "Request failed (" + res.status + ")");
    }
    return data || {};
  }

  async function readInstalled() {
    const bridge = window.magpie;
    if (!bridge || typeof bridge.read !== "function") {
      state.installed = [];
      state.installedIds = new Set();
      state.installedNames = new Set();
      state.installedBaseUrls = new Map();
      state.hostApi = {
        available: false,
        hasBaseUrls: false,
        read: "providers:list",
        fields: [],
        error: "magpie.read is not available in this page (standalone preview or an older Magpie)",
      };
      return false;
    }
    try {
      const list = await bridge.read("providers:list", {});
      if (Array.isArray(list)) {
        readInstalledList(list);
        return true;
      }
      state.hostApi = {
        available: false,
        hasBaseUrls: false,
        read: "providers:list",
        fields: [],
        error: "magpie.read('providers:list') returned an unexpected value",
      };
      return false;
    } catch (error) {
      state.hostApi = {
        available: false,
        hasBaseUrls: false,
        read: "providers:list",
        fields: [],
        error: error && error.message ? error.message : String(error || "providers:list refused"),
      };
      return false;
    }
  }

  async function load(options) {
    const refresh = Boolean(options && options.refresh);
    if (state.refreshing) return;
    if (refresh) {
      state.refreshing = true;
      renderHeader();
    } else if (!state.providers.length) {
      state.loading = true;
      render();
    }
    try {
      const data = await fetchProviders(refresh);
      state.providers = Array.isArray(data.providers) ? data.providers : [];
      state.warnings = Array.isArray(data.warnings) ? data.warnings : [];
      state.updatedAt = typeof data.updatedAt === "string" ? data.updatedAt : "";
      state.stale = Boolean(data.stale);
      state.error = "";
      await readInstalled();
      const ids = new Set(state.providers.map((provider) => provider.id));
      for (const id of [...state.expanded]) {
        if (!ids.has(id)) state.expanded.delete(id);
      }
    } catch (error) {
      state.error = error && error.message ? error.message : String(error);
    } finally {
      state.loading = false;
      state.refreshing = false;
      render();
    }
  }

  function renderHeader() {
    const summary = $("summary");
    const updated = $("updated");
    const refresh = $("refresh");
    const label = $("refresh-label");
    const c = counts();

    if (summary) {
      if (state.loading && !state.providers.length) {
        summary.textContent = "Loading free LLM API providers…";
      } else if (state.providers.length) {
        const parts = [c.all + (c.all === 1 ? " provider" : " providers")];
        if (c.nokey) parts.push(c.nokey + " no key");
        if (c.added) parts.push(c.added + " added");
        summary.textContent = parts.join(" · ");
      } else {
        summary.textContent = "No providers loaded";
      }
    }

    if (updated) {
      if (state.updatedAt) {
        const date = new Date(state.updatedAt);
        const valid = !Number.isNaN(date.getTime());
        updated.textContent = valid
          ? "Updated " + date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
          : "";
        updated.title = valid ? "Last fetched " + date.toLocaleString() : state.updatedAt;
        updated.hidden = !updated.textContent;
      } else {
        updated.hidden = true;
      }
    }

    if (refresh) refresh.disabled = state.loading || state.refreshing;
    if (refresh) refresh.classList.toggle("spinning", state.refreshing);
    if (label) label.textContent = state.refreshing ? "Refreshing…" : "Refresh";
  }

  function renderWarning() {
    const box = $("warning");
    if (!box) return;
    const lines = [];
    if (state.providers.length > 0) {
      if (state.error) lines.push("Refresh failed: " + state.error);
      for (const warning of state.warnings) lines.push(warning);
    }
    if (!lines.length) {
      box.hidden = true;
      box.replaceChildren();
      return;
    }
    box.hidden = false;
    box.replaceChildren(
      ...lines.map((line) => {
        const row = document.createElement("div");
        row.className = "warning-line";
        row.textContent = line;
        return row;
      }),
    );
  }

  function renderViews() {
    for (const button of document.querySelectorAll("#views .pill")) {
      const view = button.dataset.view || "providers";
      button.setAttribute("aria-pressed", String(state.view === view));
    }
  }

  function renderFilters() {
    const c = counts();
    for (const button of document.querySelectorAll("#filters .pill")) {
      const filter = button.dataset.filter || "all";
      button.setAttribute("aria-pressed", String(state.filter === filter));
      const badge = button.querySelector(".pill-count");
      if (badge) badge.textContent = String(c[filter] ?? 0);
    }
  }

  /**
   * Says what the Added check could actually read from Magpie. Magpie's
   * providers:list read gives ids and names (and a logo), not base URLs;
   * the page states that instead of implying a URL comparison ran.
   */
  function renderDetectionNote() {
    const box = $("detection-note");
    if (!box) return;
    if (!state.providers.length) {
      box.hidden = true;
      box.textContent = "";
      return;
    }
    let message;
    if (!state.hostApi.available) {
      message = "Added check unavailable: " + (state.hostApi.error || "magpie.read('providers:list') is not available.");
    } else if (state.hostApi.hasBaseUrls) {
      message = "Added check: Magpie providers:list (id, name and base URL).";
    } else {
      message =
        "Added check: Magpie providers:list gives id and name only (no base URL), so matching uses canonical id and name; a same-endpoint provider with a different name may not be flagged.";
    }
    box.textContent = message;
    box.title = state.hostApi.fields.length ? "providers:list fields: " + state.hostApi.fields.join(", ") : "";
    box.hidden = false;
  }

  function renderSkeleton() {
    const wrap = el("div", "skeleton-list");
    for (let i = 0; i < 4; i++) {
      const card = el("div", "card skeleton-card");
      card.appendChild(el("div", "skeleton-line w-40"));
      card.appendChild(el("div", "skeleton-line w-90"));
      card.appendChild(el("div", "skeleton-line w-65"));
      card.appendChild(el("div", "skeleton-line w-50"));
      wrap.appendChild(card);
    }
    return wrap;
  }

  function renderErrorState() {
    const box = el("div", "state-card");
    box.appendChild(el("h2", "state-title", "Couldn't load free APIs"));
    box.appendChild(
      el(
        "p",
        "state-text",
        "The provider lists could not be reached. Check your internet connection and try again.",
      ),
    );
    if (state.error && state.error !== "no-sources") {
      box.appendChild(el("p", "state-detail", state.error));
    }
    for (const warning of state.warnings) {
      box.appendChild(el("p", "state-detail", warning));
    }
    const retry = el("button", "btn btn-primary", "Try again");
    retry.type = "button";
    retry.addEventListener("click", () => load({ refresh: true }));
    box.appendChild(retry);
    return box;
  }

  function renderEmptyState() {
    const box = el("div", "state-card");
    const subject = state.view === "models" ? "models" : "providers";
    box.appendChild(el("h2", "state-title", state.view === "models" ? "No models match" : "No providers match"));
    const query = state.query.trim();
    const suffix = {
      all: "",
      nokey: " with no key required",
      added: " already added to Magpie",
    }[state.filter] || "";
    box.appendChild(
      el("p", "state-text", query ? "Nothing matches “" + query + "”" + suffix + "." : "No " + subject + suffix + "."),
    );
    const clear = el("button", "btn btn-secondary", "Clear search and filters");
    clear.type = "button";
    clear.addEventListener("click", () => {
      state.query = "";
      state.filter = "all";
      const input = $("search");
      if (input) input.value = "";
      render();
    });
    box.appendChild(clear);
    return box;
  }

  async function openKeyPage(provider, button) {
    if (!provider.keysUrl) return;
    button.disabled = true;
    try {
      const result = await postJson("api/open", { url: provider.keysUrl });
      if (result && result.ok) {
        showToast("Opened the key page in your browser");
      } else {
        await copyText(provider.keysUrl, "Couldn't open the browser — key page link copied");
      }
    } catch {
      await copyText(provider.keysUrl, "Couldn't open the browser — key page link copied");
    } finally {
      button.disabled = false;
    }
  }

  async function addToMagpie(provider, button, mode) {
    const copy = mode === "copy";
    if (!provider.importable || state.addedBusy.has(provider.id)) return;
    state.addedBusy.add(provider.id);
    const original = button.textContent;
    button.disabled = true;
    button.textContent = copy ? "Preparing…" : "Opening…";
    try {
      const payload = {
        providerId: provider.id,
        installed: state.installed,
        ...(copy ? { mode: "copy" } : {}),
      };
      const result = await postJson("api/import", payload);
      if (result && result.ok) {
        if (copy) {
          showToast(
            provider.requiresKey
              ? "Magpie's import dialog should now be open for a separate copy — paste your key and press Add; the existing provider is untouched"
              : "Magpie's import dialog should now be open for a separate copy — press Add (no key needed); the existing provider is untouched",
          );
        } else {
          showToast(
            provider.requiresKey
              ? "Magpie's import dialog should now be open — paste your API key and press Add"
              : "Magpie's import dialog should now be open — press Add (no key needed)",
          );
        }
      } else if (result && result.link) {
        await copyText(
          result.link,
          copy
            ? "Couldn't open Magpie automatically — copy import link copied (creates a separate provider entry)"
            : "Couldn't open Magpie automatically — import link copied",
        );
      } else {
        showToast("Could not open Magpie's import dialog");
      }
    } catch (error) {
      showToast(error && error.message ? error.message : "Could not start the import");
    } finally {
      state.addedBusy.delete(provider.id);
      button.disabled = false;
      button.textContent = original;
    }
  }

  const ADDED_KEY_NOTE =
    "Already added — to keep your existing keys, open this provider in Magpie's Providers editor and click Add another key.";
  const COPY_NOTE =
    "Add as copy creates a separate provider entry with a new id and name rather than appending to the existing one.";

  /** Shared by the provider cards and the models view rows. */
  function renderProviderActions(provider) {
    const actions = el("div", "card-actions");
    const getKey = el("button", "btn btn-secondary", "Get Key");
    getKey.type = "button";
    if (!provider.keysUrl) {
      getKey.disabled = true;
      getKey.title = "No API key or signup page listed";
    } else {
      getKey.title = "Open " + provider.keysUrl + " in your browser";
      getKey.addEventListener("click", () => openKeyPage(provider, getKey));
    }
    actions.appendChild(getKey);

    if (isAdded(provider)) {
      // Magpie's import replaces an existing provider with the same id
      // (key and all), so the primary slot is a safe status, never a direct
      // Replace. The reader adds another key in Magpie's own editor.
      const safe = el("span", "btn btn-secondary added-state", "Added");
      safe.setAttribute("role", "status");
      safe.title = ADDED_KEY_NOTE;
      actions.appendChild(safe);

      if (provider.importable) {
        const copy = el("button", "btn btn-secondary", "Add as copy");
        copy.type = "button";
        copy.title =
          "Open Magpie's import dialog with a unique id and name so it creates a separate provider entry instead of replacing the existing one";
        copy.addEventListener("click", () => addToMagpie(provider, copy, "copy"));
        actions.appendChild(copy);
      }

      const noteText = ADDED_KEY_NOTE + (provider.importable ? " " + COPY_NOTE : "");
      const note = el("p", "added-note", noteText);
      note.title = noteText;
      actions.appendChild(note);

      if (!provider.importable && provider.importBlockedReason) {
        actions.appendChild(el("span", "blocked-hint", provider.importBlockedReason));
      }
      return actions;
    }

    const add = el("button", "btn btn-primary", "Add to Magpie");
    add.type = "button";
    if (!provider.importable) {
      add.disabled = true;
      add.title = provider.importBlockedReason || "This provider cannot be imported";
    } else {
      add.title = "Open Magpie's import dialog with this provider prefilled";
      add.addEventListener("click", () => addToMagpie(provider, add));
    }
    actions.appendChild(add);

    if (!provider.importable && provider.importBlockedReason) {
      actions.appendChild(el("span", "blocked-hint", provider.importBlockedReason));
    }
    return actions;
  }

  function renderCard(provider) {
    const card = el("article", "card");
    card.dataset.id = provider.id;

    const head = el("div", "card-head");
    const titleRow = el("div", "card-title-row");
    titleRow.appendChild(renderIcon(provider));
    const title = el("h2", "card-title", provider.name);
    titleRow.appendChild(title);

    if (provider.status) {
      const status = el("span", "status");
      const dot = el("span", "status-dot status-" + statusClass(provider.status));
      dot.title = provider.status;
      dot.setAttribute("aria-hidden", "true");
      status.appendChild(dot);
      status.appendChild(el("span", "status-text", provider.status));
      titleRow.appendChild(status);
    }

    if (!provider.requiresKey) {
      const badge = el("span", "badge badge-nokey", "No Key");
      badge.title = "No API key needed";
      titleRow.appendChild(badge);
    }
    if (isAdded(provider)) {
      const badge = el("span", "badge badge-added", "Added");
      badge.title = "Already in Magpie";
      titleRow.appendChild(badge);
    }
    titleRow.appendChild(renderCaveats(provider));
    head.appendChild(titleRow);
    head.appendChild(renderSourceTags(provider));
    card.appendChild(head);

    // The end-date warning leads: it is the one thing the reader must see.
    const ending = renderEndingNotice(provider);
    if (ending) card.appendChild(ending);

    if (provider.notes) {
      const notes = el("p", "notes", provider.notes);
      notes.title = provider.notes;
      card.appendChild(notes);
    }

    if (provider.rateLimits) {
      const limits = el("p", "limits");
      limits.appendChild(el("span", "limits-label", "Limits: "));
      limits.appendChild(document.createTextNode(provider.rateLimits));
      limits.title = provider.rateLimits;
      card.appendChild(limits);
    }

    const baseRow = el("div", "field-row");
    baseRow.appendChild(el("span", "field-label", "Base URL"));
    if (provider.baseUrl) {
      const code = el("code", "url", provider.baseUrl);
      code.title = provider.baseUrl;
      baseRow.appendChild(code);
      const copy = el("button", "btn btn-ghost btn-small", "Copy");
      copy.type = "button";
      copy.title = "Copy base URL";
      copy.addEventListener("click", () => copyText(provider.baseUrl, "Base URL copied"));
      baseRow.appendChild(copy);
    } else {
      baseRow.appendChild(el("span", "muted", "No public API endpoint listed"));
    }
    card.appendChild(baseRow);

    const modelsWrap = el("div", "models");
    const modelsHead = el("div", "models-head");
    const listed = Array.isArray(provider.models) ? provider.models : [];
    const total = Math.max(Number(provider.freeModelsCount) || 0, listed.length);
    const countLabel = listed.length
      ? "Models (" + listed.length + (total > listed.length ? " of " + total : "") + ")"
      : "Models";
    modelsHead.appendChild(el("span", "field-label", countLabel));
    modelsWrap.appendChild(modelsHead);

    if (!listed.length) {
      modelsWrap.appendChild(
        el(
          "span",
          "muted",
          total > 0 ? total + " free models listed by source, model ids unavailable" : "No free models listed",
        ),
      );
    } else {
      const expanded = state.expanded.has(provider.id);
      const visible = expanded ? listed : listed.slice(0, 4);
      const chips = el("div", "model-chips");
      const details = new Map(
        (Array.isArray(provider.modelDetails) ? provider.modelDetails : []).map((detail) => [detail.id, detail]),
      );
      for (const modelId of visible) {
        const detail = details.get(modelId);
        const parts = [];
        if (detail && detail.context) parts.push("context " + detail.context);
        if (detail && detail.maxOutput) parts.push("max output " + detail.maxOutput);
        if (detail && detail.modality) parts.push(detail.modality);
        if (detail && detail.rateLimit) parts.push(detail.rateLimit);
        const chip = el("button", "model-chip", modelId);
        chip.type = "button";
        chip.title = parts.length
          ? modelId + " — " + parts.join(" · ") + " (click to copy)"
          : modelId + " (click to copy)";
        chip.addEventListener("click", () => copyText(modelId, "Model id copied"));
        chips.appendChild(chip);
      }
      modelsWrap.appendChild(chips);

      if (listed.length > 4) {
        const toggle = el(
          "button",
          "btn btn-ghost btn-small models-toggle",
          expanded ? "Show less" : "Show all " + listed.length + " models",
        );
        toggle.type = "button";
        toggle.addEventListener("click", () => {
          if (state.expanded.has(provider.id)) state.expanded.delete(provider.id);
          else state.expanded.add(provider.id);
          renderContent();
        });
        modelsWrap.appendChild(toggle);
      }
    }
    card.appendChild(modelsWrap);

    card.appendChild(renderProviderActions(provider));
    return card;
  }

  function renderModelProviderRow(provider) {
    const row = el("div", "model-provider-row");
    const info = el("div", "model-provider-info");

    const titleRow = el("div", "card-title-row");
    titleRow.appendChild(renderIcon(provider));
    titleRow.appendChild(el("span", "model-provider-name", provider.name));
    if (!provider.requiresKey) {
      const badge = el("span", "badge badge-nokey", "No Key");
      badge.title = "No API key needed";
      titleRow.appendChild(badge);
    }
    if (isAdded(provider)) {
      const badge = el("span", "badge badge-added", "Added");
      badge.title = "Already in Magpie";
      titleRow.appendChild(badge);
    }
    titleRow.appendChild(renderCaveats(provider));
    info.appendChild(titleRow);
    // The same source tags as the provider cards, so a model's rows say
    // which lists vouch for each provider.
    info.appendChild(renderSourceTags(provider));

    const ending = renderEndingNotice(provider);
    if (ending) info.appendChild(ending);

    if (provider.rateLimits) {
      const limits = el("p", "limits");
      limits.appendChild(el("span", "limits-label", "Limits: "));
      limits.appendChild(document.createTextNode(provider.rateLimits));
      limits.title = provider.rateLimits;
      info.appendChild(limits);
    }
    row.appendChild(info);

    row.appendChild(renderProviderActions(provider));
    return row;
  }

  function renderModelCard(group) {
    const card = el("article", "card model-card");
    card.dataset.model = group.name;

    const head = el("div", "card-head");
    const titleRow = el("div", "card-title-row");
    titleRow.appendChild(el("h2", "card-title model-title", group.name));
    titleRow.appendChild(
      el(
        "span",
        "model-provider-count",
        group.providers.length + (group.providers.length === 1 ? " provider" : " providers"),
      ),
    );
    head.appendChild(titleRow);
    const copy = el("button", "btn btn-ghost btn-small", "Copy id");
    copy.type = "button";
    copy.title = "Copy model id";
    copy.addEventListener("click", () => copyText(group.name, "Model id copied"));
    head.appendChild(copy);
    card.appendChild(head);

    const listEl = el("div", "model-providers");
    for (const provider of group.providers) listEl.appendChild(renderModelProviderRow(provider));
    card.appendChild(listEl);
    return card;
  }

  function renderContent() {
    const content = $("content");
    if (!content) return;
    content.replaceChildren();

    if (state.loading && !state.providers.length) {
      content.appendChild(renderSkeleton());
      return;
    }
    if (!state.providers.length) {
      content.appendChild(renderErrorState());
      return;
    }

    const list = filteredProviders();
    if (!list.length) {
      content.appendChild(renderEmptyState());
      return;
    }

    const listEl = el("div", "list");
    if (state.view === "models") {
      for (const group of modelGroups()) listEl.appendChild(renderModelCard(group));
    } else {
      for (const provider of list) listEl.appendChild(renderCard(provider));
    }
    content.appendChild(listEl);
  }

  function render() {
    renderHeader();
    renderWarning();
    renderViews();
    renderFilters();
    renderDetectionNote();
    renderContent();
  }

  function init() {
    const root = document.documentElement;
    root.dataset.theme = meta("theme") === "dark" ? "dark" : "light";
    try {
      const tokens = JSON.parse(meta("tokens") || "{}");
      for (const [key, value] of Object.entries(tokens)) {
        if (typeof value === "string" && value.trim()) root.style.setProperty("--magpie-" + key, value);
      }
    } catch {
      // Fallback CSS colours remain in place.
    }

    const search = $("search");
    if (search) {
      search.addEventListener("input", () => {
        state.query = search.value || "";
        renderContent();
      });
    }
    for (const button of document.querySelectorAll("#views .pill")) {
      button.addEventListener("click", () => {
        state.view = button.dataset.view || "providers";
        render();
      });
    }
    for (const button of document.querySelectorAll("#filters .pill")) {
      button.addEventListener("click", () => {
        state.filter = button.dataset.filter || "all";
        render();
      });
    }
    const refresh = $("refresh");
    if (refresh) refresh.addEventListener("click", () => load({ refresh: true }));

    if (window.magpie && typeof window.magpie.onTheme === "function") {
      window.magpie.onTheme((theme) => {
        if (theme && typeof theme.dark === "boolean") {
          root.dataset.theme = theme.dark ? "dark" : "light";
        }
      });
    }
    if (window.magpie && typeof window.magpie.onVisibility === "function") {
      window.magpie.onVisibility((visible) => {
        if (visible && state.providers.length) {
          readInstalled().then(() => render());
        }
      });
    }

    const bridge = window.magpie;
    const ready = bridge && bridge.ready ? Promise.resolve(bridge.ready).catch(() => null) : Promise.resolve(null);
    let settled = false;
    const start = () => {
      if (settled) return;
      settled = true;
      load({ refresh: false });
    };
    const timer = setTimeout(start, 800);
    ready.then(() => {
      clearTimeout(timer);
      start();
    });
    render();
  }

  init();
})();
