import { KB_FALLBACK, KNOWLEDGE, answerFromKnowledge, type Bilingual, type Lang } from "@digieurope/shared";
import { maySend, ontologyExtract } from "./agentContract.js";
import { chatText, llmAvailable, parseJsonObject } from "./llm.js";

export interface AssistantAnswer {
  answer: string;
  sources: { label: string; url: string }[];
  mode: "retrieval" | "live";
  matched: boolean;
}

export function retrieve(question: string, lang: Lang): AssistantAnswer {
  const hit = answerFromKnowledge(question);
  if (!hit) return { answer: KB_FALLBACK.answer[lang], sources: [KB_FALLBACK.source], mode: "retrieval", matched: false };
  return { answer: hit.answer[lang], sources: [hit.source], mode: "retrieval", matched: true };
}

/** The student assistant's contract (Agent › Contracts, `student_assistant`): it may send the model knowledge entries, nothing else. */
const SENDS = ["knowledge"];
export const liveAvailable = () => llmAvailable() && maySend("student_assistant", SENDS).ok;

/**
 * Optional live answer. The model may only use the curated entries below and must name the entry ids it used;
 * sources are taken from those entries, never from the model's own text. Any failure falls back to retrieval.
 */
export async function askLive(question: string, lang: Lang, fetchImpl: typeof fetch = fetch): Promise<AssistantAnswer> {
  if (!liveAvailable()) return retrieve(question, lang);
  const context = KNOWLEDGE.map((e) => `[${e.id}] ${e.question.en}: ${e.answer.en}`).join("\n");
  const system =
    `${ontologyExtract("student_assistant", SENDS)}\n\nYOUR TASK:\n` +
    "You answer general questions about Germany's Auslands-BAföG using ONLY the numbered facts provided. " +
    "Never state or imply a decision about the user's own case; amounts are estimates. If the facts do not answer the question, say so. " +
    `Reply with JSON only: {"answer": string in ${lang === "de" ? "German" : "English"}, "entryIds": string[] of the fact ids you used}.\n\nFACTS:\n${context}`;
  const r = await chatText({ system, messages: [{ role: "user", content: question.slice(0, 500) }], maxTokens: 500, json: true, timeoutMs: 8000 }, fetchImpl);
  const parsed = "text" in r ? (parseJsonObject(r.text) as { answer?: string; entryIds?: string[] } | null) : null;
  const entries = KNOWLEDGE.filter((e) => parsed?.entryIds?.includes(e.id));
  if (!parsed?.answer || entries.length === 0) return retrieve(question, lang);
  return { answer: parsed.answer, sources: entries.map((e) => e.source), mode: "live", matched: true };
}

export type { Bilingual };
