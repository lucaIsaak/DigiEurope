import type { Application, CaseStatus } from "@digieurope/shared";
import { NEW, ontology, type Actor, type Ontology } from "./ontologyDoc.js";
import type { Store } from "./store.js";

/**
 * Status changes, checked against the lifecycles in docs/ontology/ (the **States** and **Transitions** tables).
 *
 * Agents are held to it: an agent does not make a change the ontology does not allow it to make, and hands the
 * case to a person instead. People and the process are not stopped (an edit of the file must not block the office),
 * but every change they make outside the ontology is recorded, and the watcher reports it.
 */

export interface TransitionCheck {
  ok: boolean;
  reason?: string;
}

/** Whether `by` may move an item of this entity type from one state to another. Types without declared states are not governed. */
export function transitionAllowed(entity: string, from: string | null, to: string, by: Actor, o: Ontology = ontology().ontology): TransitionCheck {
  if (from === to) return { ok: true };
  const type = o.types.find((t) => t.type === entity);
  if (!type?.states) return { ok: true };
  const t = type.transitions?.find((x) => x.from === from && x.to === to);
  if (!t) return { ok: false, reason: `The ontology has no change ${from ?? NEW} → ${to} for ${type.label.en}.` };
  if (!t.by.includes(by)) return { ok: false, reason: `The ontology lets only ${t.by.join(", ")} change ${type.label.en} from ${from ?? NEW} to ${to}, not ${by}.` };
  return { ok: true };
}

/** Checks a case's status change and records it if the ontology does not allow it. Never blocks. */
export function noteCaseTransition(store: Store, app: Application, to: CaseStatus, by: Actor, now: Date): TransitionCheck {
  const r = transitionAllowed("case", app.status, to, by);
  if (!r.ok) store.noteViolation({ entity: "case", itemId: app.id, label: app.reference, from: app.status, to, by, at: now.toISOString(), reason: r.reason! });
  return r;
}
