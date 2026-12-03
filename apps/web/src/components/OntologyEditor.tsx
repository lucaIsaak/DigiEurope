"use client";

import { ArrowRight, Bot, Check, CornerDownRight, MessageSquarePlus, PencilLine, Search, Sparkles, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Spinner } from "@/components/ui";
import { api, ApiError, type OntologyEntity, type OntologyProposal, type OntologyView } from "@/lib/api";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/messages";

const GROUPS = ["organisation", "process", "rules", "documents", "systems", "federal", "cases"] as const;
const firstSentence = (s: string) => /^(.+?[.!?])(\s|$)/.exec(s)?.[1] ?? s;

/**
 * The ontology as cards, by area. An administrator picks one, says in their own words what is wrong, and accepts,
 * rejects or refines what the AI proposes. Accepted changes are written to docs/ontology/office.md.
 */
export function OntologyEditor({ isAdmin, onChanged }: { isAdmin: boolean; onChanged: () => void }) {
  const { t, bi, dateTime } = useI18n();
  const [view, setView] = useState<OntologyView | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  /** One agent picked on the Agent card: its contract is shown first and highlighted. */
  const [agent, setAgent] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState("");
  const [refine, setRefine] = useState("");
  const [refining, setRefining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => api.ontology().then(setView).catch(() => undefined), []);
  useEffect(() => void load(), [load]);

  const layerLabel = useCallback(
    (layer?: string) => (!layer || layer === "core" ? t("ont.layer.core") : layer === "office" ? t("ont.layer.office") : view?.packs.find((p) => p.name === layer)?.title ?? layer),
    [t, view],
  );

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (view?.types ?? []).filter((e) => !q || [e.type, e.label.de, e.label.en, e.description, ...e.attributes.map((a) => a.name)].some((x) => x.toLowerCase().includes(q)));
  }, [view, query]);

  if (!view) return <Spinner label={t("common.loading")} />;
  const entity = view.types.find((e) => e.type === selected) ?? null;
  const forEntity = view.proposals.filter((p) => p.entity === selected);
  const active = forEntity.find((p) => p.status === "open") ?? null;
  const past = forEntity.filter((p) => p.status !== "open");

  const run = async (f: () => Promise<OntologyProposal>, after?: (p: OntologyProposal) => void) => {
    setBusy(true);
    setError(null);
    try {
      const p = await f();
      after?.(p);
      await load();
      if (p.status === "accepted") onChanged();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="ont">
      <section className="ont-board" aria-label={t("ctx.view.ontology")}>
        <div className="ont-tools">
          <label className="ont-search">
            <Search size={14} aria-hidden />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("ont.search")} aria-label={t("ont.search")} />
          </label>
          <span className="muted small">
            {t("ont.files")}: {view.files.map(layerLabel).join(" + ")}
          </span>
        </div>
        {view.error && (
          <div className="ont-note bad small" role="alert">
            <strong>{t("ont.error")}</strong>
            <ul>{view.error.slice(0, 5).map((e) => <li key={e}>{e}</li>)}</ul>
          </div>
        )}
        <div className="ont-groups">
          {GROUPS.map((g) => {
            const cards = shown.filter((e) => e.group === g);
            if (!cards.length) return null;
            return (
              <div key={g} className={`ont-group g-${g}`}>
                <h3><i aria-hidden />{t(`sch.group.${g}` as MessageKey)} <span className="muted num">{cards.length}</span></h3>
                <div className="ont-cards">
                  {cards.map((e) => e.type === "agent" && view.contracts.length > 0 ? (
                    <AgentCard key={e.type} e={e} view={view} selected={e.type === selected} picked={selected === "agent" ? agent : null} onPick={(a) => { setSelected("agent"); setAgent(a); setRefining(false); setError(null); }} />
                  ) : (
                    <Card key={e.type} e={e} selected={e.type === selected} open={view.proposals.some((p) => p.entity === e.type && p.status === "open")} layerLabel={layerLabel} onClick={() => { setSelected(e.type === selected ? null : e.type); setAgent(null); setRefining(false); setError(null); }} />
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <aside className="ont-panel">
        {!entity ? (
          <div className="ont-intro">
            <h2>{t("ont.title")}</h2>
            <p className="muted">{t("ont.lead")}</p>
            <ol className="ont-steps">
              <li>{t("ont.step1")}</li>
              <li>{t("ont.step2")}</li>
              <li>{t("ont.step3")}</li>
            </ol>
            <p className="small muted">{t("ont.where", { file: view.officeFile })}</p>
            {!view.llm && <p className="ont-note warn small">{t("ont.noLlm")}</p>}
            {!isAdmin && <p className="ont-note small">{t("ont.readOnly")}</p>}
            {view.proposals.length > 0 && (
              <>
                <h3 className="ont-h3">{t("ont.recent")}</h3>
                <ul className="ont-history">
                  {view.proposals.slice(0, 8).map((p) => (
                    <li key={p.id}>
                      <button type="button" className="ont-link" onClick={() => p.entity && setSelected(p.entity)}>
                        <Status p={p} />
                        <span>{p.turns[0]?.text}</span>
                      </button>
                      <span className="muted small">{view.types.find((e) => e.type === p.entity)?.label ? bi(view.types.find((e) => e.type === p.entity)!.label) : ""} · {p.createdBy} · {dateTime(p.updatedAt)}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        ) : (
          <div className="ont-detail">
            <div className={`ont-detail-head g-${entity.group}`}>
              <div>
                <h2>{bi(entity.label)}</h2>
                <span className="muted small"><code>{entity.type}</code> · {t(`sch.group.${entity.group}` as MessageKey)} · <span className={`ont-layer l-${entity.layer ?? "core"}`}>{layerLabel(entity.layer)}</span> · {t("ont.items", { n: entity.count })}</span>
              </div>
              <button type="button" className="icon-button" onClick={() => setSelected(null)} aria-label={t("ont.close")}><X size={16} /></button>
            </div>
            <p className="ont-desc">{entity.description.replace(/\*\*/g, "") || <span className="muted">{t("ont.noDescription")}</span>}</p>

            {active ? (
              <Thread p={active} busy={busy} isAdmin={isAdmin} refining={refining} refine={refine} setRefine={setRefine} layerLabel={layerLabel}
                onAccept={() => run(() => api.acceptOntology(active.id))}
                onReject={() => run(() => api.rejectOntology(active.id))}
                onRefine={() => (refining ? run(() => api.refineOntology(active.id, refine), () => { setRefine(""); setRefining(false); }) : setRefining(true))}
                onCancelRefine={() => setRefining(false)}
              />
            ) : isAdmin ? (
              <form className="ont-ask" onSubmit={(ev) => { ev.preventDefault(); if (message.trim()) void run(() => api.proposeOntology(entity.type, message), () => setMessage("")); }}>
                <label htmlFor="ont-msg"><MessageSquarePlus size={15} aria-hidden />{t("ont.askLabel")}</label>
                <textarea id="ont-msg" rows={4} value={message} onChange={(e) => setMessage(e.target.value)} placeholder={t("ont.askPlaceholder", { name: bi(entity.label) })} disabled={busy} />
                <button type="submit" className="button button-small" disabled={busy || !message.trim()}>
                  <Sparkles size={14} className={busy ? "spin" : undefined} />{busy ? t("ont.thinking") : t("ont.ask")}
                </button>
              </form>
            ) : (
              <p className="ont-note small">{t("ont.readOnly")}</p>
            )}
            {error && <p className="ont-note bad small" role="alert">{error}</p>}

            <Details e={entity} view={view} layerLabel={layerLabel} onPick={(x) => { setSelected(x); setAgent(null); }} agent={agent} />

            {past.length > 0 && (
              <>
                <h3 className="ont-h3">{t("ont.history")}</h3>
                <ul className="ont-history">
                  {past.map((p) => (
                    <li key={p.id}>
                      <div><Status p={p} /> <span>{p.turns[0]?.text}</span></div>
                      <span className="muted small">{p.decidedBy} · {dateTime(p.decidedAt)}</span>
                      {p.applied && (p.applied.changes.length > 0 || p.applied.requests.length > 0) && (
                        <span className="muted small">
                          {p.applied.changes.length > 0 && t("ont.wrote", { n: p.applied.changes.length, file: p.applied.file })}
                          {p.applied.requests.length > 0 && ` ${t("ont.requested", { n: p.applied.requests.length })}`}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}

function Card({ e, selected, open, layerLabel, onClick }: { e: OntologyEntity; selected: boolean; open: boolean; layerLabel: (l?: string) => string; onClick: () => void }) {
  const { t, bi } = useI18n();
  // Layers that add fields to this element, besides the one that declares it.
  const added = [...new Set(e.attributes.map((a) => a.layer).filter((l): l is string => Boolean(l) && l !== (e.layer ?? "core")))];
  return (
    <button type="button" className={`ont-card${selected ? " on" : ""}`} aria-pressed={selected} onClick={onClick}>
      <span className="ont-card-head">
        <strong>{bi(e.label)}</strong>
        {open && <span className="ont-dot" title={t("ont.openProposal")} aria-label={t("ont.openProposal")} />}
        <span className="num muted small">{e.count}</span>
      </span>
      <span className="ont-card-desc">{firstSentence(e.description)}</span>
      <span className="ont-card-foot">
        <span className={`ont-layer l-${e.layer ?? "core"}`}>{layerLabel(e.layer)}</span>
        {added.map((l) => <span key={l} className={`ont-layer l-${l}`}>+ {layerLabel(l)}</span>)}
        <span className="muted small">{e.attributes.length === 1 ? t("ont.field1") : t("ont.fieldsN", { n: e.attributes.length })}</span>
      </span>
    </button>
  );
}

/**
 * The Agent card shows every agent by name, in its two kinds, so they can be seen without opening anything.
 * The name opens the Agent element with that agent's contract highlighted.
 */
function AgentCard({ e, view, selected, picked, onPick }: { e: OntologyEntity; view: OntologyView; selected: boolean; picked: string | null; onPick: (agent: string | null) => void }) {
  const { t, bi } = useI18n();
  return (
    <div className={`ont-card ont-card-agents${selected ? " on" : ""}`}>
      <button type="button" className="ont-card-main" aria-pressed={selected && !picked} onClick={() => onPick(null)}>
        <span className="ont-card-head">
          <strong>{bi(e.label)}</strong>
          <span className="num muted small">{view.contracts.length}</span>
        </span>
        <span className="ont-card-desc">{firstSentence(e.description)}</span>
      </button>
      {(["autonomous", "assistant"] as const).map((kind) => {
        const list = view.contracts.filter((c) => (c.kind || "autonomous") === kind);
        if (!list.length) return null;
        return (
          <div key={kind} className="ont-agent-row">
            <span className="small muted">{t(`ont.kind.${kind}` as MessageKey)}</span>
            {list.map((c) => (
              <button key={c.agent} type="button" className={`ont-agent k-${kind}${picked === c.agent ? " on" : ""}`} aria-pressed={picked === c.agent} title={t(`ont.kind.${kind}.hint` as MessageKey)} onClick={() => onPick(c.agent)}>
                {kind === "autonomous" ? <Bot size={12} aria-hidden /> : <Sparkles size={12} aria-hidden />}
                {c.agent.replace(/_/g, " ")}
              </button>
            ))}
          </div>
        );
      })}
    </div>
  );
}

function Details({ e, view, layerLabel, onPick, agent }: { e: OntologyEntity; view: OntologyView; layerLabel: (l?: string) => string; onPick: (type: string) => void; agent?: string | null }) {
  const { t, bi } = useI18n();
  const focused = useRef<HTMLLIElement | null>(null);
  useEffect(() => {
    focused.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [agent]);
  const name = (id: string) => bi(view.types.find((x) => x.type === id)?.label ?? { de: id, en: id });
  const out = view.relations.filter((r) => r.from === e.type && !r.shortcut);
  const inc = view.relations.filter((r) => r.to === e.type && r.from !== e.type && !r.shortcut);
  return (
    <div className="ont-sections">
      <details open>
        <summary>{t("ont.fields")} <span className="muted num">{e.attributes.length}</span></summary>
        <ul className="ont-list">
          {e.attributes.map((a) => (
            <li key={a.name}>
              <span><code>{a.name}</code> <span className="muted small">{a.type}</span></span>
              <span className="small">{a.description}</span>
              {(a.layer ?? e.layer ?? "core") !== (e.layer ?? "core") && <span className={`ont-layer l-${a.layer}`}>{layerLabel(a.layer)}</span>}
            </li>
          ))}
        </ul>
      </details>
      {(out.length > 0 || inc.length > 0) && (
        <details open={out.length + inc.length <= 4}>
          <summary>{t("ont.relations")} <span className="muted num">{out.length + inc.length}</span></summary>
          <ul className="ont-list">
            {out.map((r) => (
              <li key={`o-${r.kind}-${r.to}`}>
                <span><ArrowRight size={12} aria-hidden /> {bi(r.label)} <button type="button" className="ont-link" onClick={() => onPick(r.to)}>{name(r.to)}</button> <span className="muted small num">{r.fromCard} → {r.toCard}</span></span>
                <span className="small">{r.description}</span>
                {(r.layer ?? "core") !== (e.layer ?? "core") && <span className={`ont-layer l-${r.layer}`}>{layerLabel(r.layer)}</span>}
              </li>
            ))}
            {inc.map((r) => (
              <li key={`i-${r.kind}-${r.from}`}>
                <span><CornerDownRight size={12} aria-hidden /> <button type="button" className="ont-link" onClick={() => onPick(r.from)}>{name(r.from)}</button> {bi(r.label)} {t("ont.this")}</span>
                <span className="small">{r.description}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {e.type === "agent" && view.contracts.length > 0 && (
        <>
          {(["autonomous", "assistant"] as const).map((kind) => {
            const list = view.contracts.filter((c) => (c.kind || "autonomous") === kind);
            if (!list.length) return null;
            return (
              <details key={kind} open>
                <summary>{t(`ont.kind.${kind}` as MessageKey)} <span className="muted num">{list.length}</span></summary>
                <p className="small muted">{t(`ont.kind.${kind}.hint` as MessageKey)}</p>
                <ul className="ont-list">
                  {list.map((c) => (
                    <li key={c.agent} ref={c.agent === agent ? focused : undefined} className={`ont-contract${c.agent === agent ? " on" : ""}`}>
                      <span>
                        <strong>{c.agent.replace(/_/g, " ")}</strong>
                        <span className={`badge ${c.model ? "warn" : "muted"}`}>{c.model ? t("ont.c.model") : t("ont.c.noModel")}</span>
                        {c.layers.filter((l) => l !== "core").map((l) => <span key={l} className={`ont-layer l-${l}`}>{layerLabel(l)}</span>)}
                      </span>
                      <span className="small"><em>{t("ont.c.reads")}</em> {c.reads.join(", ") || "—"}</span>
                      <span className="small"><em>{t("ont.c.writes")}</em> {c.writes.join(", ") || t("ont.c.nothing")}</span>
                      {c.confirmedBy && <span className="small"><em>{t("ont.c.confirmedBy")}</em> {c.confirmedBy}</span>}
                      {c.handsOver && <span className="small muted">{c.handsOver}</span>}
                    </li>
                  ))}
                </ul>
              </details>
            );
          })}
        </>
      )}
      {e.states && (
        <details>
          <summary>{t("ont.states")} <span className="muted num">{e.states.length}</span></summary>
          <p className="small muted">{t("ont.statesLater")}</p>
          <ul className="ont-list">
            {e.states.map((s) => <li key={s.id}><span><code>{s.id}</code> {bi(s.label)}</span><span className="small">{s.description}</span></li>)}
          </ul>
        </details>
      )}
    </div>
  );
}

function Status({ p }: { p: OntologyProposal }) {
  const { t } = useI18n();
  const cls = p.status === "accepted" ? "ok" : p.status === "rejected" ? "muted" : "warn";
  return <span className={`badge ${cls}`}>{t(`ont.status.${p.status}` as MessageKey)}</span>;
}

function Thread(props: {
  p: OntologyProposal;
  busy: boolean;
  isAdmin: boolean;
  refining: boolean;
  refine: string;
  setRefine: (s: string) => void;
  layerLabel: (l?: string) => string;
  onAccept: () => void;
  onReject: () => void;
  onRefine: () => void;
  onCancelRefine: () => void;
}) {
  const { t, bi, dateTime } = useI18n();
  const { p, busy } = props;
  const last = p.turns.at(-1);
  const pv = last?.role === "ai" ? last.preview : undefined;
  const canAccept = Boolean(last?.role === "ai" && last.changes?.length && pv && !pv.problems.length);
  return (
    <div className="ont-thread" aria-live="polite">
      <h3 className="ont-h3"><PencilLine size={14} aria-hidden />{t("ont.proposal")}</h3>
      {p.turns.map((turn, i) => (
        <div key={i} className={`ont-turn ${turn.role}`}>
          <span className="ont-turn-who small muted">{turn.role === "ai" ? <><Sparkles size={12} aria-hidden /> {t("ont.ai")}</> : turn.by} · {dateTime(turn.at)}</span>
          <p>{turn.text}</p>
          {turn.preview && i === p.turns.length - 1 && (
            <div className="ont-preview">
              {turn.preview.changes.length > 0 && (
                <ul className="ont-changes">
                  {turn.preview.changes.map((c, j) => {
                    const req = turn.preview!.requests.find((r) => bi(r.text) === bi(c));
                    return (
                      <li key={j} className={req ? "request" : ""}>
                        <span>{bi(c)}</span>
                        {req && <span className="small">{bi(req.reason)}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
              {turn.preview.problems.length > 0 && (
                <div className="ont-note bad small">
                  <strong>{t("ont.problems")}</strong>
                  <ul>{turn.preview.problems.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              )}
              {turn.preview.impact.length > 0 && (
                <div className="ont-impact small">
                  <strong>{t("ont.impact")}</strong>
                  <ul>{turn.preview.impact.map((x, j) => <li key={j}>{bi(x)}</li>)}</ul>
                </div>
              )}
              <p className="small muted">{t("ont.writesTo", { file: turn.preview.file })}</p>
            </div>
          )}
        </div>
      ))}
      {props.isAdmin && (
        <>
          {props.refining && (
            <textarea rows={3} value={props.refine} onChange={(e) => props.setRefine(e.target.value)} placeholder={t("ont.refinePlaceholder")} aria-label={t("ont.refine")} autoFocus disabled={busy} />
          )}
          <div className="ont-actions">
            {!props.refining && (
              <button type="button" className="button button-small" onClick={props.onAccept} disabled={busy || !canAccept}>
                <Check size={14} />{t("ont.accept")}
              </button>
            )}
            <button type="button" className="button button-ghost button-small" onClick={props.onRefine} disabled={busy || (props.refining && !props.refine.trim())}>
              <Sparkles size={14} className={busy ? "spin" : undefined} />{props.refining ? (busy ? t("ont.thinking") : t("ont.sendRefine")) : t("ont.refine")}
            </button>
            {props.refining ? (
              <button type="button" className="button button-ghost button-small" onClick={props.onCancelRefine} disabled={busy}>{t("common.cancel")}</button>
            ) : (
              <button type="button" className="button button-ghost button-small danger" onClick={props.onReject} disabled={busy}>
                <X size={14} />{t("ont.reject")}
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
}
