/**
 * The one place that talks to a language model, for every agent and assistant. Two providers, one is used:
 *
 * - OpenRouter (OPENROUTER_API_KEY), which speaks the OpenAI chat format and routes to many models, or
 * - Anthropic (ANTHROPIC_API_KEY), if no OpenRouter key is set.
 *
 * Callers ask for a tier, not a model: `fast` (cheap, for reading, comparing and short texts) or `strong` (for writing
 * a process or changing one). The model per tier is a setting: LLM_MODEL_FAST / LLM_MODEL_STRONG, or the older
 * OPENROUTER_MODEL, ANTHROPIC_MODEL, PROCESS_AI_MODEL and ANTHROPIC_EXTRACT_MODEL.
 *
 * Every call returns text, parsed JSON or null / an error. Callers must treat a failure as "ask a person" or "use the
 * simulated path", never as a guess.
 */

export type Provider = "openrouter" | "anthropic";
export type Tier = "fast" | "strong";

export const llmProvider = (): Provider | null => (process.env.OPENROUTER_API_KEY ? "openrouter" : process.env.ANTHROPIC_API_KEY ? "anthropic" : null);
export const llmAvailable = () => llmProvider() !== null;
/** For messages that say how to switch AI on. */
export const LLM_KEYS = "OPENROUTER_API_KEY or ANTHROPIC_API_KEY";

export function llmModel(tier: Tier = "fast", provider: Provider | null = llmProvider()): string {
  const e = process.env;
  if (provider === "anthropic") {
    return tier === "strong" ? (e.LLM_MODEL_STRONG ?? e.PROCESS_AI_MODEL ?? e.ANTHROPIC_EXTRACT_MODEL ?? "claude-sonnet-5-5") : (e.LLM_MODEL_FAST ?? e.ANTHROPIC_MODEL ?? "claude-haiku-5-5");
  }
  const fast = e.LLM_MODEL_FAST ?? e.OPENROUTER_MODEL ?? "google/gemini-2.5-flash-lite";
  return tier === "strong" ? (e.LLM_MODEL_STRONG ?? e.PROCESS_AI_MODEL ?? fast) : fast;
}

export type LlmPart = { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } } | { type: "file"; file: { filename: string; file_data: string } };
export interface LlmMessage {
  role: "user" | "assistant";
  content: string | LlmPart[];
}

/** A document as a message part: a PDF as a file, an image as an image. */
export function documentPart(content: Buffer, mimeType: string, filename = "document"): LlmPart {
  const url = `data:${mimeType};base64,${content.toString("base64")}`;
  return mimeType === "application/pdf" ? { type: "file", file: { filename, file_data: url } } : { type: "image_url", image_url: { url } };
}

/** The same parts in Anthropic's format. */
function anthropicContent(content: string | LlmPart[]) {
  if (typeof content === "string") return content;
  return content.map((p) => {
    if (p.type === "text") return { type: "text", text: p.text };
    const url = p.type === "file" ? p.file.file_data : p.image_url.url;
    const [, media, data] = /^data:([^;]+);base64,(.*)$/s.exec(url) ?? [];
    return p.type === "file" || media === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : { type: "image", source: { type: "base64", media_type: media, data } };
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface ChatOptions {
  system: string;
  messages: LlmMessage[];
  tier?: Tier;
  maxTokens?: number;
  /** OpenRouter only: ask for a JSON object. */
  json?: boolean;
  timeoutMs?: number;
}

/** One model call. Rate limits and server errors are retried with a growing pause; then it gives up with the reason. */
export async function chatText(o: ChatOptions, fetchImpl: typeof fetch = fetch): Promise<{ text: string } | { error: string }> {
  const provider = llmProvider();
  if (!provider) return { error: `No language model key is set (${LLM_KEYS}).` };
  const model = llmModel(o.tier ?? "fast", provider);
  const signal = () => AbortSignal.timeout(o.timeoutMs ?? 40_000);
  const request = () =>
    provider === "openrouter"
      ? fetchImpl("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: { authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`, "content-type": "application/json", "x-title": "Application agents" },
          body: JSON.stringify({ model, max_tokens: o.maxTokens ?? 800, temperature: 0, ...(o.json ? { response_format: { type: "json_object" } } : {}), messages: [{ role: "system", content: o.system }, ...o.messages] }),
          signal: signal(),
        })
      : fetchImpl("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: { "x-api-key": String(process.env.ANTHROPIC_API_KEY), "anthropic-version": "2023-06-01", "content-type": "application/json" },
          body: JSON.stringify({ model, max_tokens: o.maxTokens ?? 800, system: o.system, messages: o.messages.map((m) => ({ role: m.role, content: anthropicContent(m.content) })) }),
          signal: signal(),
        });
  try {
    let res = await request();
    for (let i = 1; i <= 4 && (res.status === 429 || res.status >= 500); i++) {
      await sleep(Number(process.env.LLM_RETRY_MS ?? 3000) * i);
      res = await request();
    }
    if (!res.ok) return { error: `The AI service answered with status ${res.status}.` };
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[]; content?: { type: string; text?: string }[] };
    const text = provider === "openrouter" ? body.choices?.[0]?.message?.content ?? "" : body.content?.find((c) => c.type === "text")?.text ?? "";
    return { text };
  } catch (e) {
    return { error: e instanceof Error && e.name === "TimeoutError" ? "The AI service did not answer in time." : "The AI service could not be reached." };
  }
}

/** The first JSON object in a model's answer, or null. */
export function parseJsonObject(text: string): unknown | null {
  try {
    return JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
}

/** One question, one JSON answer. Null when there is no model, it fails, or the answer is not JSON. */
export async function chatJson(system: string, user: string | LlmPart[], fetchImpl: typeof fetch = fetch, maxTokens = 800, tier: Tier = "fast"): Promise<unknown | null> {
  const r = await chatText({ system, messages: [{ role: "user", content: user }], maxTokens, tier, json: true }, fetchImpl);
  return "text" in r ? parseJsonObject(r.text) : null;
}
