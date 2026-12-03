// Scripted data for the /demo animation. Everything here is illustrative: the four rooms are a
// simplification (the ontology knows roles, not rooms), the timings are plausible, not measured.

export type Lang = "de" | "en";
export type Bi = { de: string; en: string };

export type LaneId = "applicant" | "reception" | "backoffice" | "admin";

export const LANES: { id: LaneId; z: number; color: number; css: string; name: Bi; sub: Bi }[] = [
  { id: "applicant", z: 4.8, color: 0xffa95e, css: "#ffa95e", name: { de: "Antragsteller·in", en: "Applicant" }, sub: { de: "Portal · Briefpost", en: "Portal · paper mail" } },
  { id: "reception", z: 1.6, color: 0x4fd0ff, css: "#4fd0ff", name: { de: "Posteingang", en: "Reception" }, sub: { de: "Eingang · Scan · Sortieren", en: "Intake · scan · sort" } },
  { id: "backoffice", z: -1.6, color: 0x7f9dff, css: "#7f9dff", name: { de: "Sachbearbeitung", en: "Back office" }, sub: { de: "Prüfen · Berechnen · Entscheiden", en: "Check · calculate · decide" } },
  { id: "admin", z: -4.8, color: 0xc293ff, css: "#c293ff", name: { de: "Amtsleitung", en: "Administrator" }, sub: { de: "Zeichnen · Auszahlung", en: "Sign-off · payout" } },
];

export const laneZ = (id: LaneId) => LANES.find((l) => l.id === id)!.z;
export const laneColor = (id: LaneId) => LANES.find((l) => l.id === id)!.color;

// ---------------------------------------------------------------------------------------------
// Act 1: today, on paper. Each stop is where the envelope arrives and on which day.

export interface Stop { lane: LaneId; x: number; day: number; label: Bi }

export const STOPS: Stop[] = [
  { lane: "applicant", x: -11, day: 0, label: { de: "Antrag per Post", en: "Application by post" } },
  { lane: "reception", x: -8.5, day: 3, label: { de: "Postweg", en: "In the post" } },
  { lane: "reception", x: -6.5, day: 5, label: { de: "Scannen & sortieren", en: "Scan & sort" } },
  { lane: "backoffice", x: -4.5, day: 12, label: { de: "Liegt im Stapel", en: "Waits in the pile" } },
  { lane: "backoffice", x: -2.5, day: 15, label: { de: "Prüfung: Unterlagen fehlen", en: "Review: documents missing" } },
  { lane: "applicant", x: -1, day: 19, label: { de: "Nachforderung per Brief", en: "Request by letter" } },
  { lane: "applicant", x: 1, day: 27, label: { de: "Eltern-Unterlagen besorgen", en: "Getting parents' papers" } },
  { lane: "reception", x: 3, day: 30, label: { de: "Post & Eingang", en: "Post & intake" } },
  { lane: "backoffice", x: 5, day: 38, label: { de: "Erneut prüfen & rechnen", en: "Re-check & calculate" } },
  { lane: "admin", x: 7, day: 43, label: { de: "Zeichnung durch Leitung", en: "Sign-off by the head" } },
  { lane: "backoffice", x: 9, day: 45, label: { de: "Bescheid schreiben", en: "Write the decision" } },
  { lane: "applicant", x: 11, day: 49, label: { de: "Bescheid per Post", en: "Decision by post" } },
];

export const HOP_T = 1.45; // seconds per hop, including a short dwell
export const HOP_MOVE = 1.2;

// ---------------------------------------------------------------------------------------------
// Act 2: the process, built from blocks. Agents and contracts follow docs/ontology/core.md.

export type Shape = "start" | "task" | "decision" | "rules" | "connector" | "end";
export type SatKind = "doc" | "letter" | "system";

export interface BlockDef {
  id: string;
  x: number;
  lane: LaneId;
  shape: Shape;
  name: Bi;
  agent?: { name: Bi; human?: boolean; note?: Bi };
  docs: { name: Bi; kind?: SatKind }[];
  rules: Bi[];
}

export const SHAPE_NAME: Record<Shape, Bi> = {
  start: { de: "Start", en: "Start" },
  task: { de: "Schritt", en: "Step" },
  decision: { de: "Entscheidung", en: "Decision" },
  rules: { de: "Regelprüfung", en: "Rule check" },
  connector: { de: "Anbindung", en: "Connector" },
  end: { de: "Ende", en: "End" },
};

export const BLOCKS: BlockDef[] = [
  {
    id: "intake", x: -9, lane: "reception", shape: "start",
    name: { de: "Antrag geht ein", en: "Application arrives" },
    docs: [{ name: { de: "Portal (digital)", en: "Portal (digital)" }, kind: "system" }, { name: { de: "Scan-Station (Papier)", en: "Scanner (paper)" }, kind: "system" }],
    rules: [],
  },
  {
    id: "read", x: -5.5, lane: "reception", shape: "task",
    name: { de: "Unterlagen lesen", en: "Read documents" },
    agent: { name: { de: "Lese-Agent", en: "Reader agent" }, note: { de: "Erkennt jedes Formular und liest die Felder", en: "Recognises each form and reads its fields" } },
    docs: [{ name: { de: "Formblatt 1 · Antrag", en: "Form 1 · application" } }, { name: { de: "Formblatt 6 · Ausland", en: "Form 6 · abroad" } }, { name: { de: "Steuerbescheid der Eltern", en: "Parents' tax notice" } }],
    rules: [],
  },
  {
    id: "complete", x: -2, lane: "reception", shape: "decision",
    name: { de: "Vollständig?", en: "Complete?" },
    agent: { name: { de: "Prüf-Agent", en: "Verification agent" }, note: { de: "Gleicht Namen und Lesesicherheit ab", en: "Checks names and how sure each reading is" } },
    docs: [],
    rules: [{ de: "Pflichtunterlagen vorhanden", en: "Required documents present" }, { de: "Unterschrift der Eltern", en: "Parents' signature" }, { de: "Name passt zum Antrag", en: "Name matches the application" }],
  },
  {
    id: "request", x: -3.8, lane: "applicant", shape: "task",
    name: { de: "Fehlendes nachfordern", en: "Request what is missing" },
    agent: { name: { de: "Korrespondenz-Agent", en: "Correspondence agent" }, note: { de: "Schreibt nur aus freigegebenen Vorlagen", en: "Writes only from approved templates" } },
    docs: [{ name: { de: "Vorlage Nachforderung", en: "Template: request" }, kind: "letter" }],
    rules: [],
  },
  {
    id: "rules", x: 1.5, lane: "backoffice", shape: "rules",
    name: { de: "Regeln prüfen", en: "Run approved rules" },
    agent: { name: { de: "Regel-Agent", en: "Rules agent" }, note: { de: "Feste Prüfungen, ohne KI", en: "Fixed checks, no AI" } },
    docs: [],
    rules: [{ de: "§ 5 Ausbildung im Ausland", en: "§ 5 Study abroad" }, { de: "§ 16 Förderungsdauer", en: "§ 16 Funding period" }, { de: "§ 21 ff. Einkommen", en: "§ 21 ff. Income" }],
  },
  {
    id: "prepare", x: 4.5, lane: "backoffice", shape: "task",
    name: { de: "Fall vorbereiten", en: "Prepare the case" },
    agent: { name: { de: "Fall-Agent", en: "Supervisor agent" }, note: { de: "Bereitet vor, entscheidet nie", en: "Prepares, never decides" } },
    docs: [{ name: { de: "Fall-Briefing", en: "Case briefing" } }, { name: { de: "Berechnung", en: "Calculation" } }],
    rules: [],
  },
  {
    id: "decide", x: 7.5, lane: "backoffice", shape: "decision",
    name: { de: "Sachbearbeitung entscheidet", en: "Caseworker decides" },
    agent: { name: { de: "Sachbearbeiter·in", en: "Caseworker" }, human: true },
    docs: [],
    rules: [{ de: "Ein Mensch entscheidet", en: "A person decides" }],
  },
  {
    id: "signoff", x: 9.5, lane: "admin", shape: "connector",
    name: { de: "Freigabe & Auszahlung", en: "Sign-off & payout" },
    agent: { name: { de: "Amtsleitung", en: "Head of office" }, human: true },
    docs: [{ name: { de: "Zahlungssystem", en: "Payment system" }, kind: "system" }],
    rules: [{ de: "Vier-Augen-Prinzip", en: "Four-eyes principle" }],
  },
  {
    id: "send", x: 11.8, lane: "applicant", shape: "end",
    name: { de: "Bescheid senden", en: "Send the decision" },
    agent: { name: { de: "Korrespondenz-Agent", en: "Correspondence agent" }, note: { de: "Mit Begründung und Rechtsgrundlage", en: "With reasons and the legal basis" } },
    docs: [{ name: { de: "Bescheid", en: "Decision letter" }, kind: "letter" }],
    rules: [],
  },
];

export const EDGES: { a: number; b: number; label?: Bi; back?: boolean }[] = [
  { a: 0, b: 1 },
  { a: 1, b: 2 },
  { a: 2, b: 4, label: { de: "ja", en: "yes" } },
  { a: 2, b: 3, label: { de: "nein", en: "no" } },
  { a: 3, b: 0, back: true },
  { a: 4, b: 5 },
  { a: 5, b: 6 },
  { a: 6, b: 7 },
  { a: 7, b: 8 },
];

// ---------------------------------------------------------------------------------------------
// Steps. The presenter steps through them; each one plays its beat and then holds.

export const S = { TITLE: 0, PAPER: 1, PAPER_SUM: 2, BUILD1: 3, BUILD2: 4, RUN1: 5, RUN2: 6, FINAL: 7 } as const;

export const BUILD_SLOT = 2.3;
export const BUILD_OFFSET = 0.5;
export const BUILD: Record<number, number[]> = { [S.BUILD1]: [0, 1, 2, 3], [S.BUILD2]: [4, 5, 6, 7, 8] };

export interface StepDef { dur: number; kicker: Bi; title: Bi; caption: Bi }

export const STEPS: StepDef[] = [
  {
    dur: 5,
    kicker: { de: "Prolog", en: "Prologue" },
    title: { de: "Ein Antrag. Vier Räume.", en: "One application. Four rooms." },
    caption: { de: "Wer den Antrag stellt, und drei Stellen im Amt. Die Räume sind zur Veranschaulichung vereinfacht.", en: "The person applying, and three places inside the office. The rooms are simplified for illustration." },
  },
  {
    dur: (STOPS.length - 1) * HOP_T + 0.6,
    kicker: { de: "Akt 1 · Heute", en: "Act 1 · Today" },
    title: { de: "Ein Antrag auf Papier", en: "An application on paper" },
    caption: { de: "Der Antrag wandert per Post und Hauspost hin und her. Jede Übergabe kostet Tage, nicht Minuten.", en: "The application travels by post and internal mail, back and forth. Every hand-over costs days, not minutes." },
  },
  {
    dur: 4,
    kicker: { de: "Akt 1 · Heute", en: "Act 1 · Today" },
    title: { de: "49 Tage bis zum Bescheid", en: "49 days to a decision" },
    caption: { de: "11 Übergaben, 3 Postwege, rund 3½ Stunden echte Arbeit. Der Rest ist Warten.", en: "11 hand-overs, 3 trips by post, about 3½ hours of real work. The rest is waiting." },
  },
  {
    dur: BUILD_OFFSET + 4 * BUILD_SLOT + 0.8,
    kicker: { de: "Akt 2 · Der Prozess", en: "Act 2 · The process" },
    title: { de: "Bausteine zusammensetzen", en: "Snapping the blocks together" },
    caption: { de: "Jeder Baustein bringt mit, was er braucht: einen Agenten, die Unterlagen, die er liest, und die Regeln, die gelten.", en: "Each block brings what it needs: an agent, the documents it reads and the rules that apply." },
  },
  {
    dur: BUILD_OFFSET + 5 * BUILD_SLOT + 0.8,
    kicker: { de: "Akt 2 · Der Prozess", en: "Act 2 · The process" },
    title: { de: "Entscheiden bleibt beim Menschen", en: "People still decide" },
    caption: { de: "Regeln laufen als feste Prüfungen. Agenten bereiten vor, die Sachbearbeitung entscheidet, die Leitung zeichnet.", en: "Rules run as fixed checks. Agents prepare, the caseworker decides, the head of office signs." },
  },
  {
    dur: 14.5,
    kicker: { de: "Akt 3 · Mit dem Prozess", en: "Act 3 · With the process" },
    title: { de: "Der Antrag kommt an", en: "The application arrives" },
    caption: { de: "Digital oder per Brief: Papier wird am Eingang gescannt. Der Lese-Agent liest jede Unterlage, der Prüf-Agent sieht sofort, was fehlt.", en: "Online or by letter: paper is scanned at intake. The reader agent reads every document, the verification agent sees at once what is missing." },
  },
  {
    dur: 15,
    kicker: { de: "Akt 3 · Mit dem Prozess", en: "Act 3 · With the process" },
    title: { de: "Vom Prüfen zum Bescheid", en: "From checking to decision" },
    caption: { de: "Regeln prüfen in Sekunden. Der Fall kommt vorbereitet an, ein Mensch entscheidet, die Auszahlung läuft über das angebundene System.", en: "Rules check in seconds. The case arrives prepared, a person decides, the payout runs through the connected system." },
  },
  {
    dur: 8,
    kicker: { de: "Vergleich", en: "Comparison" },
    title: { de: "Von 49 Tagen auf 1 Tag", en: "From 49 days to 1 day" },
    caption: { de: "Gleicher Antrag, gleiche Regeln, gleiche Menschen, die entscheiden. Nur die Wege dazwischen sind weg.", en: "Same application, same rules, same people deciding. Only the waiting in between is gone." },
  },
];

// ---------------------------------------------------------------------------------------------
// Act 3: the run. Times are seconds inside the step.

export type TravelFrom = number | "portal";
export interface Travel { from: TravelFrom; to: number; s: number; e: number }
export type AgentTarget = { doc: number } | { rule: number };
export interface AgentMove { at: number; to: AgentTarget; hold: number }

export interface RunDef {
  travels: Travel[];
  active: [block: number, s: number, e: number][];
  moves: Record<number, AgentMove[]>;
  clock: [number, number][]; // step time → processing seconds
  days: [number, number][]; // step time → calendar days
}

export const RUN: Record<number, RunDef> = {
  [S.RUN1]: {
    travels: [
      { from: "portal", to: 0, s: 0, e: 1.8 },
      { from: 0, to: 1, s: 2.2, e: 2.8 },
      { from: 1, to: 2, s: 6.0, e: 6.6 },
      { from: 2, to: 3, s: 8.6, e: 9.2 },
      { from: 3, to: 0, s: 11.9, e: 12.7 },
      { from: 0, to: 1, s: 12.7, e: 13.2 },
      { from: 1, to: 2, s: 13.2, e: 13.7 },
    ],
    active: [[0, 1.6, 2.2], [1, 2.8, 6.0], [2, 6.6, 8.6], [3, 9.2, 10.8], [2, 13.7, 14.5]],
    moves: {
      1: [{ at: 3.1, to: { doc: 0 }, hold: 0.75 }, { at: 4.15, to: { doc: 1 }, hold: 0.75 }, { at: 5.2, to: { doc: 2 }, hold: 0.6 }],
      2: [{ at: 6.9, to: { rule: 0 }, hold: 0.35 }, { at: 7.4, to: { rule: 1 }, hold: 0.35 }, { at: 7.9, to: { rule: 2 }, hold: 0.35 }, { at: 13.95, to: { rule: 1 }, hold: 0.4 }],
      3: [{ at: 9.5, to: { doc: 0 }, hold: 0.5 }],
    },
    clock: [[0, 0], [1.8, 4], [2.8, 8], [6.0, 46], [6.6, 48], [8.6, 63], [9.2, 65], [10.8, 78], [11.9, 78], [13.7, 96], [14.5, 100]],
    days: [[0, 0], [10.8, 0], [11.9, 1], [14.5, 1]],
  },
  [S.RUN2]: {
    travels: [
      { from: 2, to: 4, s: 0, e: 0.6 },
      { from: 4, to: 5, s: 3.0, e: 3.6 },
      { from: 5, to: 6, s: 6.2, e: 6.8 },
      { from: 6, to: 7, s: 9.4, e: 10.0 },
      { from: 7, to: 8, s: 12.0, e: 12.6 },
    ],
    active: [[4, 0.6, 3.0], [5, 3.6, 6.2], [6, 6.8, 9.4], [7, 10.0, 12.0], [8, 12.6, 15.5]],
    moves: {
      4: [{ at: 1.1, to: { rule: 0 }, hold: 0.3 }, { at: 1.6, to: { rule: 1 }, hold: 0.3 }, { at: 2.1, to: { rule: 2 }, hold: 0.3 }],
      5: [{ at: 4.0, to: { doc: 0 }, hold: 0.8 }, { at: 5.1, to: { doc: 1 }, hold: 0.8 }],
      8: [{ at: 12.9, to: { doc: 0 }, hold: 0.5 }],
    },
    clock: [[0, 100], [0.6, 102], [3.0, 104], [3.6, 106], [6.2, 140], [6.8, 142], [9.4, 562], [10.0, 566], [12.0, 686], [12.6, 688], [14.2, 700], [15, 700]],
    days: [[0, 1], [15, 1]],
  },
};

/** When a rule tile turns green (1) or red (2), by step. */
export const RULE_EVENTS: { step: number; block: number; rule: number; at: number; state: 1 | 2 }[] = [
  { step: S.RUN1, block: 2, rule: 0, at: 6.95, state: 1 },
  { step: S.RUN1, block: 2, rule: 1, at: 7.45, state: 2 },
  { step: S.RUN1, block: 2, rule: 2, at: 7.95, state: 1 },
  { step: S.RUN1, block: 2, rule: 1, at: 14.05, state: 1 },
  { step: S.RUN2, block: 4, rule: 0, at: 1.15, state: 1 },
  { step: S.RUN2, block: 4, rule: 1, at: 1.65, state: 1 },
  { step: S.RUN2, block: 4, rule: 2, at: 2.15, state: 1 },
  { step: S.RUN2, block: 6, rule: 0, at: 8.8, state: 1 },
  { step: S.RUN2, block: 7, rule: 0, at: 10.6, state: 1 },
];

export const BADGES: { id: string; text: Bi; tone: "bad" | "ok" | "wait" | "info"; block: number; from: [number, number]; to?: [number, number]; offset: [number, number, number] }[] = [
  { id: "sig", text: { de: "Unterschrift der Eltern fehlt", en: "Parents' signature missing" }, tone: "bad", block: 2, from: [S.RUN1, 7.45], to: [S.RUN1, 14.05], offset: [1.4, 0.4, 0.9] },
  { id: "wait", text: { de: "Wartet auf Unterlagen · 1 Tag", en: "Waiting for documents · 1 day" }, tone: "wait", block: 3, from: [S.RUN1, 10.8], to: [S.RUN1, 12.2], offset: [2.6, 0.3, 0.4] },
  { id: "complete", text: { de: "Vollständig", en: "Complete" }, tone: "ok", block: 2, from: [S.RUN1, 14.1], to: [S.RUN2, 0.8], offset: [1.4, 0.4, 0.9] },
  { id: "rulesok", text: { de: "3 von 3 Regeln erfüllt · 0,4 s", en: "3 of 3 rules met · 0.4 s" }, tone: "ok", block: 4, from: [S.RUN2, 2.3], to: [S.RUN2, 4.0], offset: [0, 1.1, 1.2] },
  { id: "approved", text: { de: "Bewilligt · 352 € / Monat", en: "Approved · €352 / month" }, tone: "ok", block: 6, from: [S.RUN2, 9.0], offset: [0, 1.25, 1.1] },
  { id: "paid", text: { de: "Auszahlung angewiesen", en: "Payout ordered" }, tone: "info", block: 7, from: [S.RUN2, 11.2], to: [S.RUN2, 13.0], offset: [0, 1.25, 1.1] },
  { id: "sent", text: { de: "Bescheid zugestellt", en: "Decision delivered" }, tone: "ok", block: 8, from: [S.RUN2, 14.2], offset: [0, 1.4, 0.6] },
];
