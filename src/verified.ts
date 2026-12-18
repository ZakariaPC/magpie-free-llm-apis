import type { Provider } from "./types.ts";

/**
 * What a live check found about a provider.
 *
 * The community lists lag behind the providers: a free tier that ended
 * months ago is still described as free, and a few listings point at an
 * endpoint or a sign-up flow that cannot be used at all. A check against
 * the provider's own docs, API or sign-up page decides the matter here,
 * once, with the reason and the source written down beside it. Nothing is
 * excluded by vendor name: every entry names the endpoint host it is about.
 *
 * All entries were checked on 2026-12-18.
 */

export type VerifiedKind = "retired" | "china" | "card" | "endpoint";

export interface VerifiedFact {
  kind: VerifiedKind;
  /** The endpoint host the fact is about. */
  host: string;
  /** When set, the base URL's path must also start with this. */
  path?: string;
  /** One sentence saying exactly what was found. */
  reason: string;
  /** Where it was found. */
  evidence: string;
  checked: string;
}

const CHECKED = "2026-12-18";

const FACTS: VerifiedFact[] = [
  // -----------------------------------------------------------------------
  // Free tiers that no longer exist
  // -----------------------------------------------------------------------
  {
    kind: "retired",
    host: "api.mistral.ai",
    reason:
      "Free mode includes no API usage: a call answers HTTP 402 with code 2314 " +
      "(billing_no_api_budget_configured, \"You need a subscription to access this API\") and the main " +
      "chat models have a rate limit of 0, until pay-as-you-go is enabled with a positive prepaid " +
      "credit balance or a paid plan is chosen.",
    evidence: "https://docs.mistral.ai/resources/error-glossary, https://docs.mistral.ai/admin/billing-usage/subscriptions",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "ollama.com",
    reason:
      "Ollama Cloud's entry plan is now \"Pay as you go — pay per token for every cloud model\"; " +
      "the pricing page lists per-million-token rates and no free hourly or monthly allowance.",
    evidence: "https://ollama.com/pricing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "llm.chutes.ai",
    reason:
      "Inference is prepaid only (\"Add prepaid credits in Billing. Requests draw from your balance\"); " +
      "the pricing page's questions are all about paying and offer no free tier — the 200 requests a " +
      "day Early Access perk was retired on March 15, 2026.",
    evidence: "https://chutes.ai/pricing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "glhf.chat",
    reason:
      "The free beta is over: glhf.chat answers Cloudflare error 526, and the service continues as " +
      "Synthetic (synthetic.new), whose pricing page lists only paid plans from $9 to $300 a month.",
    evidence: "https://glhf.chat/, https://synthetic.new/pricing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "api.x.ai",
    reason:
      "No free API tier is documented: the pricing page lists only per-token rates and the billing " +
      "pages describe prepaid credits or monthly invoicing. The former $25 promotional credits are gone " +
      "(the API itself has moved to api.grok.com).",
    evidence: "https://docs.grok.com/developers/pricing, https://docs.grok.com/console/billing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "api.grok.com",
    reason:
      "No free API tier is documented: the pricing page lists only per-token rates and the billing " +
      "pages describe prepaid credits or monthly invoicing. The former $25 promotional credits are gone.",
    evidence: "https://docs.grok.com/developers/pricing, https://docs.grok.com/console/billing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "api.llm7.io",
    reason:
      "No free model is left: the live model list prices all 88 models (the cheapest chat model at " +
      "$0.01 per million input tokens, 82 of them flagged usage_based_only) and a call without a key " +
      "answers 401.",
    evidence: "https://api.llm7.io/v1/models",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "api.arliai.com",
    reason:
      "Paid only: plans run from $15 to $160 a month and the site lists no free plan (the free tier " +
      "ended November 28, 2026).",
    evidence: "https://www.arliai.com/pricing",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "api.iteracompute.com",
    reason:
      "Pay as you go (\"optional wallet from $0.10 / 1M input\"); the only free tokens left are an " +
      "invite-a-friend bonus paid after the invited account's first top-up (the free promotion ended " +
      "November 25, 2026).",
    evidence: "https://iteracompute.com/",
    checked: CHECKED,
  },
  {
    kind: "retired",
    host: "inference.hetzner.com",
    reason:
      "\"Is there a free trial? No. We bill by consumption\" — the Inference API is pay-as-you-go per " +
      "token; the free beta it launched with has ended.",
    evidence: "https://docs.hetzner.com/ai/inference-api/faq/",
    checked: CHECKED,
  },

  // -----------------------------------------------------------------------
  // Listings that need a mainland-Chinese phone number or identity
  // -----------------------------------------------------------------------
  {
    kind: "china",
    host: "api.moark.com",
    reason:
      "Sign-in needs a mainland Chinese mobile number: the login form's phone field is prefixed +86 " +
      "and validated against ^1[3-9]\\d{9}$, and the session only completes after that number is " +
      "verified by SMS. Operated in China (ICP 粤ICP备2025437811号); the pages are in Chinese.",
    evidence: "https://moark.com/login, https://moark.com/docs/getting-started",
    checked: CHECKED,
  },
  {
    kind: "china",
    host: "ark.cn-beijing.volces.com",
    reason:
      "The mainland Volcengine Ark platform requires real-name authentication (实名认证) before its " +
      "cloud resources can be used. Its international counterpart, BytePlus ModelArk, is listed apart.",
    evidence: "https://docs.volcengine.com/docs/ark/platform-capabilities-overview",
    checked: CHECKED,
  },
  {
    kind: "china",
    host: "spark-api-open.xf-yun.com",
    reason:
      "The listing is for iFlytek's mainland open platform (xfyun.cn), whose FAQ says real-name " +
      "authentication is required by law (云服务的用户必须提供真实信息) and which registers by phone number.",
    evidence: "https://www.xfyun.cn/doc/account/Account&application_description.html",
    checked: CHECKED,
  },
  {
    kind: "china",
    host: "api.baichuan-ai.com",
    reason:
      "A mainland platform rather than a self-serve signup: accounts are the phone number they are " +
      "registered with (account + SMS code, per the user agreement), the API docs require real-name " +
      "authentication before a key is issued, and a trial is now requested through a " +
      "business-consultation form.",
    evidence:
      "https://www.baichuan-ai.com/article/user-agreement, https://platform.baichuan-ai.com/docs/text-Embedding",
    checked: CHECKED,
  },

  // -----------------------------------------------------------------------
  // Listings whose endpoint cannot be used
  // -----------------------------------------------------------------------
  {
    kind: "endpoint",
    host: "inference.friendli.ai",
    reason:
      "The listed base URL has no chat route (/v1/chat/completions answers 404), and FriendliAI " +
      "publishes no API trial credit (its serverless endpoints are marked isFree: false).",
    evidence: "https://inference.friendli.ai/v1/chat/completions, https://friendli.ai/pricing",
    checked: CHECKED,
  },
  {
    kind: "endpoint",
    host: "api.nlpcloud.io",
    reason:
      "The listed base URL has no OpenAI-compatible chat route (/v1/chat/completions and /v1/models " +
      "answer 404).",
    evidence: "https://api.nlpcloud.io/v1/chat/completions",
    checked: CHECKED,
  },
  {
    kind: "endpoint",
    host: "api.inola.ai",
    path: "/v1/infer",
    reason:
      "The listed base URL has no chat route (/v1/infer/chat/completions answers 404): Inola serves " +
      "specialized decision models through POST /v1/infer, not a chat LLM.",
    evidence: "https://api.inola.ai/v1/infer/chat/completions, https://inola.ai/",
    checked: CHECKED,
  },
];

/**
 * A free tier that is still available but has a known end date. It stays
 * listed with a warning until then, and is retired by the filters after.
 */
export interface WindDown {
  host: string;
  /** The last day the API answers (inclusive), as YYYY-MM-DD. */
  endsOn: string;
  /** The last day, written out, for the warning. */
  endsLabel: string;
  note: string;
  evidence: string;
  checked: string;
}

const WIND_DOWNS: WindDown[] = [
  {
    host: "api.inceptionlabs.ai",
    endsOn: "2026-12-28",
    endsLabel: "December 28, 2026",
    note:
      "Mercury API wind-down: fully available through December 28, 2026; after that date API requests " +
      "stop being served.",
    evidence: "https://docs.inceptionlabs.ai/support/wind-down",
    checked: CHECKED,
  },
];

function hostOf(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function pathOf(url: string): string {
  if (!url) return "";
  try {
    return new URL(url).pathname.toLowerCase().replace(/\/+$/, "") || "/";
  } catch {
    return "";
  }
}

function matches(fact: VerifiedFact, baseUrl: string): boolean {
  if (hostOf(baseUrl) !== fact.host) return false;
  return !fact.path || pathOf(baseUrl).startsWith(fact.path);
}

/**
 * The verified fact that leaves a provider out, or null. A wind-down counts
 * once its end date has passed: the provider retires itself that day.
 */
export function verifiedExclusion(provider: Provider, now: number = Date.now()): VerifiedFact | null {
  const baseUrl = provider.baseUrl || provider.openAiBaseUrl;
  if (!baseUrl) return null;
  const fact = FACTS.find((entry) => matches(entry, baseUrl));
  if (fact) return fact;
  if (provider.endsOn && hasPassed(provider.endsOn, now)) {
    const windDown = windDownFor(baseUrl);
    return {
      kind: "retired",
      host: hostOf(baseUrl),
      reason: windDown
        ? `The free offer ended on ${provider.endsOn}: ${windDown.note}`
        : `The free offer ended on ${provider.endsOn}.`,
      evidence: windDown?.evidence ?? "",
      checked: windDown?.checked ?? "",
    };
  }
  return null;
}

/** Whether a YYYY-MM-DD date lies before the start of the day that `now` falls in. */
function hasPassed(date: string, now: number): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return false;
  // UTC day boundaries: an end date is a calendar day, wherever the reader is.
  const endOfDay = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59, 999);
  return now > endOfDay;
}

/** The wind-down that applies to a provider's endpoint, if any. */
export function windDownFor(baseUrl: string): WindDown | null {
  const host = hostOf(baseUrl);
  return host ? WIND_DOWNS.find((entry) => entry.host === host) ?? null : null;
}

/** The days left until an end date, rounded up; 0 once it has passed. */
export function daysLeft(date: string, now: number = Date.now()): number {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!match) return 0;
  const startOfDay = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Math.max(0, Math.ceil((startOfDay - now) / 86_400_000));
}

/** The rule bucket a verified fact is reported under. */
export function ruleOf(kind: VerifiedKind): "chinaOnly" | "cardRequired" | "unusable" | "retired" {
  if (kind === "china") return "chinaOnly";
  if (kind === "card") return "cardRequired";
  if (kind === "endpoint") return "unusable";
  return "retired";
}
