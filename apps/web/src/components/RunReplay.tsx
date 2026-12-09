"use client";

import { NODE_CATALOG, RULES, type NodeKind, type RunLogEntry } from "@digieurope/shared";
import { BaseEdge, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { Check, Mail, Pause, Play, RotateCcw, X } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, type ProcessRunView } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";

/** What the canvas shows at one moment of a replay: which steps were reached (with a short result), the one now, and the connections taken. */
export interface ReplayFrame {
  chips: Map<string, { text: string; tone: "ok" | "warn" | "info" }>;
  active: string | null;
  path: Set<string>;
  hot: string | null;
  /** The last step has been reached. */
  done: boolean;
}

type EdgeLite = { id: string; source: string; sourceHandle?: string | null; target: string };
type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

const STEP_MS = 1150;
const lines = (s?: string) => (s ?? "").split("\n").map((x) => x.replace(/^•\s*/, "").trim()).filter(Boolean);

/** A short result of a step, as the chip on the canvas shows it. */
export function chipFor(l: RunLogEntry, t: T, ruleTitle: (id: string) => string): { text: string; tone: "ok" | "warn" | "info" } {
  const o = l.outputs ?? {};
  switch (l.kind) {
    case "trigger": return { text: t("replay.chip.started"), tone: "info" };
    case "assign_caseworker": return { text: `→ ${o.caseworker ?? "?"}`, tone: "info" };
    case "check_inputs": return l.handle === "complete" ? { text: t("replay.chip.allThere"), tone: "ok" } : { text: t("replay.chip.missing", { n: o.missing_inputs_count ?? lines(o.missing_inputs).length }), tone: "warn" };
    case "read_documents": return { text: t("replay.chip.read", { n: lines(o.documents_read).length }), tone: lines(o.unreadable_documents).length ? "warn" : "ok" };
    case "run_rules": {
      if (l.handle === "complete") return { text: t("replay.chip.rulesOk"), tone: "ok" };
      const ids = /: (.+)$/.exec(l.note)?.[1]?.split(", ") ?? [];
      return { text: `✗ ${ids.map(ruleTitle).join(", ") || t("replay.chip.open", { n: o.open_count ?? "?" })}`, tone: "warn" };
    }
    case "condition": return { text: l.handle === "yes" ? t("case.info.yes") : t("case.info.no"), tone: "info" };
    case "request_documents":
    case "send_notification": return { text: t("replay.chip.sent"), tone: "info" };
    case "human_task": return { text: t("replay.chip.waiting"), tone: "info" };
    case "end": return { text: t("replay.chip.end"), tone: "ok" };
    default: return { text: "✓", tone: "ok" };
  }
}

/** The edge the case is travelling along right now: the normal line plus a dot that runs from start to end once. */
export function ReplayEdge(props: EdgeProps) {
  const [path] = getSmoothStepPath({ ...props, borderRadius: 14 });
  const anim = useRef<SVGAnimateMotionElement>(null);
  useEffect(() => {
    // Inserted after the page started, so it is begun by hand; otherwise it would count as already over.
    anim.current?.beginElement();
  }, [path]);
  return (
    <>
      <BaseEdge path={path} markerEnd={props.markerEnd} style={props.style} />
      <circle r={7} className="replay-dot">
        <animateMotion ref={anim} dur={`${STEP_MS * 0.7}ms`} begin="indefinite" fill="freeze" path={path} keyPoints="0;1" keyTimes="0;1" calcMode="spline" keySplines="0.4 0 0.2 1" />
      </circle>
    </>
  );
}
export const replayEdgeTypes = { replay: ReplayEdge };

/** Recent runs of the process, and a step-by-step replay of one of them on the canvas. */
export function RunReplay({ category, edges, stepName, onFrame, onClose }: {
  category: string;
  edges: EdgeLite[];
  stepName: (nodeId: string) => string | undefined;
  onFrame: (f: ReplayFrame | null) => void;
  onClose: () => void;
}) {
  const { t, bi, dateTime, tk } = useI18n();
  const [runs, setRuns] = useState<ProcessRunView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [at, setAt] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [openMail, setOpenMail] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);

  useEffect(() => {
    api.processRuns(category).then((r) => { setRuns(r); setSel((s) => s ?? r[0]?.id ?? null); }).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, [category]);

  const run = runs?.find((r) => r.id === sel) ?? null;
  // Only the steps of this process (not the marker between runs, not steps that were deleted since).
  const steps = useMemo(() => (run?.log ?? []).filter((l) => l.note !== "— new run —" && stepName(l.nodeId) !== undefined), [run, stepName]);
  const ruleTitle = (id: string) => bi(RULES.find((r) => r.id === id)?.title ?? { de: id, en: id });
  const edgeOf = (a?: RunLogEntry, b?: RunLogEntry) => (a && b ? edges.find((e) => e.source === a.nodeId && (e.sourceHandle ?? "out") === (a.handle ?? "out") && e.target === b.nodeId)?.id ?? null : null);

  // Each moment of the replay becomes a frame for the canvas.
  useEffect(() => {
    // Before ▶ the canvas stays as it is; the first frame fades everything the case has not reached yet.
    if (!run || at === 0) {
      onFrame(null);
      return;
    }
    const reached = steps.slice(0, at);
    const chips = new Map(reached.map((l) => [l.nodeId, chipFor(l, t, ruleTitle)] as const));
    const path = new Set<string>();
    for (let i = 1; i < reached.length; i++) { const id = edgeOf(reached[i - 1], reached[i]); if (id) path.add(id); }
    onFrame({ chips, active: reached.at(-1)?.nodeId ?? null, path, hot: edgeOf(reached.at(-2), reached.at(-1)), done: at >= steps.length });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, at, steps, edges]);
  useEffect(() => () => onFrame(null), []); // eslint-disable-line react-hooks/exhaustive-deps

  // Playing: one step at a time; stops at the end.
  useEffect(() => {
    if (!playing) return;
    if (at >= steps.length) { setPlaying(false); return; }
    const timer = setTimeout(() => setAt((x) => x + 1), at === 0 ? 350 : STEP_MS);
    return () => clearTimeout(timer);
  }, [playing, at, steps.length]);

  const mailRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // At the end the message is what matters: bring it into view.
    if (at > 0 && at >= steps.length) mailRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
    else listRef.current?.querySelector(".now")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [at, steps.length]);

  const play = () => {
    if (at >= steps.length) setAt(0);
    setOpenMail(false);
    setPlaying(true);
  };
  const mailOf = (l: RunLogEntry) => run?.mails.find((m) => m.nodeId === l.nodeId) ?? (l.outputs?.request_text ? { subject: l.outputs.request_subject ?? "", body: l.outputs.request_text } : null);
  const done = Boolean(run) && at >= steps.length && steps.length > 0;
  const finalMail = done ? [...steps].reverse().map(mailOf).find(Boolean) ?? null : null;

  return (
    <section className="ws-replay" aria-label={t("replay.title")}>
      <div className="drawer-bar">
        <strong>{t("replay.title")}</strong>
        {run && (
          <>
            <button className="button button-small" type="button" onClick={playing ? () => setPlaying(false) : play} disabled={!steps.length}>
              {playing ? <Pause size={14} /> : <Play size={14} />}{playing ? t("replay.pause") : at > 0 && at < steps.length ? t("replay.resume") : t("replay.play")}
            </button>
            <button className="icon-button" type="button" aria-label={t("replay.restart")} title={t("replay.restart")} onClick={() => { setPlaying(false); setAt(0); setOpenMail(false); }}><RotateCcw size={15} /></button>
            <span className="small muted num">{t("replay.progress", { n: Math.min(at, steps.length), total: steps.length })}</span>
          </>
        )}
        <span className="ws-spacer" />
        <span className="small muted">{t("replay.note")}</span>
        <button className="icon-button" type="button" aria-label={t("builder.close")} onClick={onClose}><X size={16} /></button>
      </div>
      {error ? (
        <p className="banner banner-warn small" style={{ margin: "1rem" }}>{error}</p>
      ) : !runs ? (
        <p className="muted" style={{ padding: "1rem" }}>{t("common.loading")}</p>
      ) : runs.length === 0 ? (
        <p className="muted" style={{ padding: "1rem" }}>{t("replay.none")}</p>
      ) : (
        <div className="cols replay-cols">
          <div className="col">
            <h3>{t("replay.runs")}</h3>
            <ul className="replay-runs">
              {runs.map((r) => (
                <li key={r.id}>
                  <button type="button" className={r.id === sel ? "on" : ""} onClick={() => { setSel(r.id); setAt(0); setPlaying(false); setOpenMail(false); }}>
                    <span className="grow">
                      <strong>{r.name}</strong>
                      <small className="muted num">{r.reference} · {dateTime(r.startedAt)}</small>
                      <span className={`pill ${r.failed ? "pill-warn" : r.status === "info_requested" ? "pill-warn" : "pill-ok"}`}>{r.failed ? t("replay.failed") : tk(`status.${r.status}`)}</span>
                    </span>
                  </button>
                  {r.id === sel && !playing && at === 0 && <button type="button" className="replay-go" aria-label={t("replay.play")} onClick={play}><Play size={16} /></button>}
                </li>
              ))}
            </ul>
          </div>
          <div className="col">
            <h3>{t("replay.steps")}</h3>
            {at === 0 ? <p className="small muted">{t("replay.pressPlay")}</p> : (
              <ol className="replay-steps" ref={listRef}>
                {steps.slice(0, at).map((l, i) => {
                  const chip = chipFor(l, t, ruleTitle);
                  const mail = mailOf(l);
                  const open = lines(l.outputs?.open_items);
                  return (
                    <li key={i} className={i === at - 1 ? "now" : ""}>
                      <span className={`rs-dot ${chip.tone}`}><Check size={11} strokeWidth={3} /></span>
                      <span className="grow">
                        <strong>{stepName(l.nodeId) || bi(NODE_CATALOG[l.kind as NodeKind]?.title ?? { de: l.kind, en: l.kind })}</strong>
                        <span className={`rs-chip ${chip.tone}`}>{chip.text}</span>
                        {l.kind === "run_rules" && open.length > 0 && <span className="rs-detail">{open[0]}</span>}
                        {mail && <button type="button" className="link-button small" onClick={() => setOpenMail(true)}><Mail size={12} /> {t("replay.showMessage")}</button>}
                      </span>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
          <div className="col" ref={mailRef}>
            <h3>{t("replay.message")}</h3>
            {finalMail || openMail ? (
              (() => {
                const m = finalMail ?? steps.slice(0, at).map(mailOf).filter(Boolean).at(-1);
                return m ? (
                  <div className="mail replay-mail">
                    <strong className="small">{m.subject}</strong>
                    <pre>{m.body}</pre>
                  </div>
                ) : <span className="muted small">{t("replay.noMessage")}</span>;
              })()
            ) : <span className="muted small">{done ? t("replay.noMessage") : t("replay.messageLater")}</span>}
          </div>
        </div>
      )}
    </section>
  );
}
