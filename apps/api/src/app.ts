import { randomUUID } from "node:crypto";
import { randomBytes } from "node:crypto";
import Fastify, { type FastifyReply } from "fastify";
import { documentProcess } from "@digieurope/shared";
import { DEMO_EXCHANGE, makeHttpClient } from "./http.js";
import {
  RULES,
  CONNECTORS,
  baselineFacts,
  paramsOf,
  diffProcess,
  processDependencies,
  upgradeTokens,
  type ProcessTest,
  describeCheck,
  estimate,
  assignCaseworker,
  checkAssignment,
  type OfficeAssignment,
  processRuleIds,
  runRuleTests,
  type Rule,
  type Application,
  type CaseStatus,
  type DocumentKind,
  type ExtractionMethod,
  type Lang,
  DEFAULT_CATEGORY,
  PROCESS_CATALOG,
  catalogVariant,
  catalogVariants,
  harmony,
  isCatalogVariant,
  referenceProcess,
  type Bilingual,
  type Condition,
  factCatalog,
  toCheck,
  type FieldType,
  type InputCondition,
  type ProcessDef,
  type ProcessInput,
  type TemplateField,
  type TemplateProposal,
  suggestTemplateFromLines,
  type StaffMember,
  type StayInfo,
  type StudentInfo,
  type ProcessRun,
  type RunLogEntry,
  type Mail,
  INTAKE_CATEGORY,
  intakeProcess,
  validateProcess,
} from "@digieurope/shared";
import { resumeRun, resumeTimer, retryRun, startRun, timerDue, type EngineCtx, type HttpRequest, type HttpResponse } from "./engine.js";
import { PEER_OFFICES, REFERENCE_SETTINGS, type OfficeProcess } from "./offices.js";
import { DEFAULT_MIN_CONFIDENCE, aiAvailable, aiExtract, flagReview, methodsInfo } from "./extraction.js";
import { Store as ScratchStore } from "./store.js";
import { askLive, liveAvailable, retrieve } from "./assistant.js";
import { agentQueue, agentStep, createAgentRunner, prepareForDecision } from "./agents.js";
import { PARENT_KINDS, addDocument, allSpecs, allTemplates, checksFor, readFor, checkNow, invite, newApplication, officeAct, open, removeDocument, submit, view, withAudit, draftFor, questionDraft, reviewReport, type OfficeAction } from "./cases.js";
import { extractDocument } from "./documents.js";
import { assistProcess, asGraph, generateProcessFrom, liveProcessAiAvailable, processAiModel } from "./generator.js";
import { readPdfLines } from "./pdf.js";
import { computeInsights } from "./metrics.js";
import { Watcher, buildGraph, eventFor } from "./context.js";
import { llmAvailable } from "./llm.js";
import { mayWrite } from "./agentContract.js";
import { ontology, reloadOntology } from "./ontologyDoc.js";
import { OFFICE_FILE, preview, propose, writeOffice, type OntologyProposal, type ProposalTurn } from "./ontologyEdit.js";
import { noteCaseTransition } from "./lifecycle.js";
import { SAMPLE_SETS, fixDocuments, formblatt8, getPerson, proposalSample, sampleDocuments, sampleLetter, type Defect } from "./samples.js";
import { deliverFromPortal, seedDemoData } from "./seed.js";
import type { Store } from "./store.js";

declare module "fastify" {
  interface FastifyRequest {
    staff: StaffMember | null;
  }
}

export interface AppOptions {
  store: Store;
  logger?: boolean;
  webUrl?: string;
  now?: () => Date;
  /** Replaces the HTTP client of the "HTTP request" step (tests). */
  http?: (req: HttpRequest) => Promise<HttpResponse>;
  /** Replaces fetch for the live process writer (tests). */
  aiFetch?: typeof fetch;
  /** How often the context watcher sweeps on its own (shown in the UI; the timer itself lives in server.ts). */
  watchIntervalMs?: number;
  /** Lets tests replace the network for the language model. */
  agentFetch?: typeof fetch;
}

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const EDITABLE: CaseStatus[] = ["draft", "info_requested"];

export function buildApp(opts: AppOptions) {
  const { store } = opts;
  /** The demo clock can run ahead of the real one (see /admin/clock), so timers can be shown without waiting. */
  const now = opts.now ?? (() => new Date(Date.now() + store.clockOffsetMs()));
  const webUrl = opts.webUrl ?? "http://localhost:3000";
  const demoApi = `${process.env.API_PUBLIC_URL ?? "http://localhost:4000"}/demo-api/`;
  const httpClient = opts.http ?? makeHttpClient(demoApi);
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 12 * 1024 * 1024 });
  app.decorateRequest("staff", null);
  const needsBuild = (method: string, url: string) =>
    url.startsWith("/office/processes") || url.startsWith("/office/http") || (method !== "GET" && (url.startsWith("/office/messages") || url === "/office/rules" || /^\/office\/rules\/[^/]+\/(approve|revoke|draft|discard)/.test(url)));
  /** Setting up how documents are read: process designers and the extractor owner. */
  const needsExtractorAccess = (method: string, url: string) => method !== "GET" && (url.startsWith("/office/inputs") || url.startsWith("/office/config"));
  /** How a template is read is decided by the extractor owner (or an administrator). */
  const needsOwner = (method: string, url: string) => method !== "GET" && (url === "/office/extraction" || /^\/office\/templates\/[^/]+\/confirm$/.test(url));
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0]!;
    const token = req.headers["x-staff-token"];
    req.staff = store.staffBySession(typeof token === "string" ? token : undefined) ?? null;
    const protectedRoute = url.startsWith("/office") || url === "/staff/me" || url === "/staff/logout";
    const oversightArea = url.startsWith("/oversight");
    if (!protectedRoute && !oversightArea) return;
    if (!req.staff) return reply.code(401).send({ error: "Please sign in as staff." });
    if (oversightArea && !req.staff.isOversight) return reply.code(403).send({ error: "Only the oversight body can compare offices." });
    if (req.staff.isOversight && url.startsWith("/office")) return reply.code(403).send({ error: "Oversight accounts do not work in an office." });
    if (url.startsWith("/office/assignment") && req.method !== "GET" && !req.staff.isAdmin) return reply.code(403).send({ error: "Only administrators can change who gets which cases." });
    if (url.startsWith("/office/connections") && req.method !== "GET" && !req.staff.isAdmin) return reply.code(403).send({ error: "Only administrators can change the office's connections." });
    if (url.startsWith("/office/staff") && !req.staff.isAdmin) return reply.code(403).send({ error: "Only administrators can do this." });
    if (url.startsWith("/office/ontology") && req.method !== "GET" && !req.staff.isAdmin) return reply.code(403).send({ error: "Only administrators can change the ontology." });
    if (needsBuild(req.method, url) && !req.staff.canBuild && !req.staff.isAdmin) return reply.code(403).send({ error: "You do not have access to the process builder." });
    if (needsOwner(req.method, url) && !req.staff.canApproveTemplates && !req.staff.isAdmin) return reply.code(403).send({ error: "Only the extractor owner can change how documents are read." });
    if (needsExtractorAccess(req.method, url) && !req.staff.canBuild && !req.staff.canApproveTemplates && !req.staff.isAdmin) return reply.code(403).send({ error: "You do not have access to document reading settings." });
  });
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: "Not found" });
  const bad = (reply: FastifyReply, error: string, code = 400) => reply.code(code).send({ error });
  const v = (a: Application) => view(store, a, webUrl, now());
  /** Hands a submitted application to the live process of the office. */
  const engineCtx = (from: Store = store, opts2: { instantWaits?: boolean } = {}): EngineCtx => ({
    now: now(),
    http: httpClient,
    instantWaits: opts2.instantWaits,
    check: (a, ids, scope) => checksFor(store, a, now(), ids, scope),
    onStatus: (a, to) => void noteCaseTransition(from, a, to, "process", now()),
    template: (id) => {
      const t = store.liveMessage(id);
      return t ? { id: t.id, name: t.name, version: t.version, subject: t.subject, body: t.body } : null;
    },
    connection: (system) => {
      const c = store.connections()[system];
      return c ? { enabled: c.enabled, mode: c.mode, name: CONNECTORS.find((x) => x.id === system)?.name.en ?? system } : null;
    },
    review: (a) => reviewReport(store, a),
    assign: (a) => {
      const table = store.assignment();
      const r = assignCaseworker(a.student.lastName, table);
      const m = store.staff().find((x) => x.id === r.staffId);
      return m ? { id: m.id, name: m.name, via: r.via, letter: r.letter, covering: r.covering } : null;
    },
    reread: async (doc, override) => {
      const f = from.readDocument(doc.id);
      if (!f) return null;
      const read = await readFor(store, f.content, doc.mimeType, override);
      // What the configured method could not read, the reader tries once with a language model, if its contract allows.
      if (read.extraction.readable || read.extraction.engine === "ai" || !llmAvailable() || from !== store) return read;
      const ai = await aiExtract(f.content, doc.mimeType, opts.agentFetch ?? fetch, allSpecs(store));
      return ai?.extraction.readable ? { kind: ai.kind, extraction: flagReview(ai.extraction, DEFAULT_MIN_CONFIDENCE) } : read;
    },
    // Agents carry out the process's steps within their contracts; the supervisor prepares each decision.
    agentStep: (agent, node, before, after, summary) => agentStep(from, agent as never, node.id, before, after, summary, now()),
    // A test run of the process (on a scratch store) checks the contracts but asks no model and briefs no one.
    ...(from === store ? { prepare: (a: Application) => prepareForDecision({ store, now, fetchImpl: opts.agentFetch }, a) } : {}),
  });
  const liveDef = () => store.process(DEFAULT_CATEGORY)?.live ?? null;
  /**
   * Runs the processes the office has live on a case. "Receive application" goes first for the sources its trigger accepts;
   * its run is kept on the case for replay. If it asked the applicant for something, the case waits; otherwise the standard process takes over.
   */
  const runLive = async (a: Application) => {
    const intake = store.process(INTAKE_CATEGORY)?.live;
    const src = String(intake?.nodes.find((n) => n.kind === "trigger")?.config.source ?? "any");
    if (intake && (src === "any" || src === a.source)) {
      const started = now().toISOString();
      const r = await startRun(intake, { ...a, flow: undefined }, engineCtx());
      const run: ProcessRun = {
        id: randomUUID(), catalogId: INTAKE_CATEGORY, processId: intake.id, version: intake.version, name: intake.name,
        startedAt: r.flow?.startedAt ?? started, finishedAt: now().toISOString(), log: r.flow?.log ?? [], status: r.status, ...(r.flow?.failed ? { failed: true } : {}),
      };
      a = { ...r, flow: a.flow, runs: [...(a.runs ?? []), run].slice(-20) };
      if (r.flow?.failed || r.status !== "submitted") return store.put(a);
    }
    const def = liveDef();
    return def ? store.put(await startRun(def, a, engineCtx())) : store.put(a);
  };

  function readFile(body: { filename?: string; mimeType?: string; dataBase64?: string } | undefined) {
    const { filename, mimeType, dataBase64 } = body ?? {};
    if (typeof dataBase64 !== "string" || !mimeType || !["application/pdf", "image/png", "image/jpeg"].includes(mimeType)) return { error: "Only PDF, PNG or JPEG files are accepted." };
    const content = Buffer.from(dataBase64, "base64");
    if (content.length === 0 || content.length > MAX_UPLOAD_BYTES) return { error: "File must be between 1 byte and 5 MB." };
    return { file: { filename: filename ?? "document.pdf", mimeType, content } };
  }

  app.get("/health", async () => ({ status: "ok", service: "bafoeg-prototype-api", time: now().toISOString() }));
  app.get("/meta", async () => ({ office: store.config().name, liveAssistant: liveAvailable(), languages: store.config().languages }));

  // ---- Student ------------------------------------------------------------
  app.post<{ Body: { student?: StudentInfo; stay?: StayInfo; language?: Lang } }>("/applications", async (req, reply) => {
    const { student, stay, language } = req.body ?? {};
    if (!student?.firstName?.trim() || !student.lastName?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(student.birthDate ?? "")) return bad(reply, "Name and birth date are required.");
    if (!stay || !/^\d{4}-\d{2}-\d{2}$/.test(stay.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(stay.endDate) || stay.endDate <= stay.startDate) return bad(reply, "Please enter a valid period.");
    if (stay.type !== "study" && stay.type !== "internship") return bad(reply, "Unknown type of stay.");
    const created = newApplication(store, { student, stay: { ...stay, tuitionFees: Math.max(0, Number(stay.tuitionFees) || 0) }, language: language === "en" ? "en" : "de" }, now());
    return reply.code(201).send(v(created));
  });

  app.get<{ Params: { id: string } }>("/applications/:id", async (req, reply) => {
    const a = store.get(req.params.id);
    return a ? v(a) : notFound(reply);
  });

  app.patch<{ Params: { id: string }; Body: { student?: Partial<StudentInfo>; stay?: Partial<StayInfo> } }>("/applications/:id", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    if (!EDITABLE.includes(a.status)) return bad(reply, "Application can no longer be edited.", 409);
    return v(store.put({ ...a, student: { ...a.student, ...req.body?.student }, stay: { ...a.stay, ...req.body?.stay }, updatedAt: now().toISOString() }));
  });

  app.post<{ Params: { id: string }; Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/applications/:id/documents", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    if (!EDITABLE.includes(a.status)) return bad(reply, "Application can no longer be edited.", 409);
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    const read = await readFor(store, r.file!.content, r.file!.mimeType);
    return reply.code(201).send(v(addDocument(store, a, r.file!, "student", now(), read)));
  });

  app.delete<{ Params: { id: string; docId: string } }>("/applications/:id/documents/:docId", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a || !a.documents.some((d) => d.id === req.params.docId)) return notFound(reply);
    if (!EDITABLE.includes(a.status)) return bad(reply, "Application can no longer be edited.", 409);
    return v(removeDocument(store, a, req.params.docId));
  });

  app.post<{ Params: { id: string } }>("/applications/:id/check", async (req, reply) => {
    const a = store.get(req.params.id);
    return a ? v(checkNow(store, a, now())) : notFound(reply);
  });

  app.post<{ Params: { id: string }; Body: { email?: string } }>("/applications/:id/parents", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const email = req.body?.email?.trim() ?? "";
    if (!/^\S+@\S+\.\S+$/.test(email)) return bad(reply, "Please enter a valid e-mail address.");
    return v(invite(store, a, email, now()));
  });

  app.post<{ Params: { id: string } }>("/applications/:id/submit", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    if (!EDITABLE.includes(a.status)) return bad(reply, "Application was already submitted.", 409);
    if (!checksFor(store, a, now()).ready) return bad(reply, "There are still items to fix.", 409);
    return v(await runLive(submit(store, a, now())));
  });

  app.get<{ Querystring: { reference?: string; birthDate?: string } }>("/status/lookup", async (req, reply) => {
    const a = store.findByReference(req.query.reference ?? "");
    if (!a || a.student.birthDate !== req.query.birthDate) return notFound(reply);
    return { id: a.id };
  });

  app.get<{ Params: { docId: string } }>("/documents/:docId", async (req, reply) => {
    const doc = store.readDocument(req.params.docId);
    if (!doc) return notFound(reply);
    return reply.header("Content-Type", doc.meta.mimeType).header("Content-Disposition", `inline; filename="${doc.meta.filename.replace(/"/g, "")}"`).header("X-Content-Type-Options", "nosniff").send(doc.content);
  });

  // ---- Parents (own link, no account) --------------------------------------
  const parentView = (a: Application) => ({
    studentName: `${a.student.firstName} ${a.student.lastName}`,
    status: a.parents.status,
    incomeYear: Number(a.stay.startDate.slice(0, 4)) - 2,
    documents: a.documents.filter((d) => PARENT_KINDS.includes(d.kind)).map((d) => ({ id: d.id, kind: d.kind, filename: d.filename, readable: d.extraction.readable, signed: d.extraction.signatures.parent, taxYear: d.extraction.fields.tax_year })),
  });

  app.get<{ Params: { token: string } }>("/parent/:token", async (req, reply) => {
    const a = store.applicationForParentToken(req.params.token);
    return a ? parentView(a) : notFound(reply);
  });

  app.post<{ Params: { token: string }; Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/parent/:token/documents", async (req, reply) => {
    const a = store.applicationForParentToken(req.params.token);
    if (!a) return notFound(reply);
    if (!EDITABLE.includes(a.status) && a.status !== "submitted") return bad(reply, "The application is already being processed.", 409);
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    const detected = extractDocument(r.file!.content, r.file!.mimeType, allSpecs(store)).kind;
    if (detected !== "unknown" && !PARENT_KINDS.includes(detected)) return bad(reply, "This looks like a document for the student, not for the parents.");
    const read = await readFor(store, r.file!.content, r.file!.mimeType);
    return reply.code(201).send(parentView(addDocument(store, a, r.file!, "parent", now(), read)));
  });

  // ---- Assistant and decision-letter reader ---------------------------------
  app.post<{ Body: { question?: string; lang?: Lang; live?: boolean } }>("/assistant", async (req, reply) => {
    const q = req.body?.question?.trim();
    if (!q) return bad(reply, "Please type a question.");
    const lang: Lang = req.body?.lang === "en" ? "en" : "de";
    return req.body?.live && liveAvailable() ? askLive(q, lang) : retrieve(q, lang);
  });

  app.post<{ Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/letter/read", async (req, reply) => {
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    const { kind, extraction } = extractDocument(r.file!.content, r.file!.mimeType, allSpecs(store));
    if (kind !== "decision_letter" || !extraction.readable) return bad(reply, "We could not read this as a decision letter. Please upload the PDF of your last letter.", 422);
    const f = extraction.fields;
    const n = (k: string) => Number(f[k] ?? 0) || 0;
    return {
      name: f.name ?? "", period_from: f.period_from ?? "", period_to: f.period_to ?? "", country: f.country ?? "", need_monthly: n("need_monthly"),
      parent_income_year: n("parent_income_year"), parent_net_monthly: n("parent_net_monthly"), parents_married: f.parents_married !== "Nein",
      siblings_in_education: n("siblings_in_education"), parent_contribution: n("parent_contribution"), grant_monthly: n("grant_monthly"),
      tuition_supplement: n("tuition_supplement"), tuition_months: n("tuition_months"), travel_allowance: n("travel_allowance"),
    };
  });

  // ---- Office -----------------------------------------------------------------
  const summary = (a: Application) => {
    const r = checksFor(store, a, now());
    const docs = (r.requirements ?? []).filter((x) => x.type === "document" && x.applies && x.required);
    return {
      docsDone: docs.filter((x) => x.state === "ok").length, docsTotal: docs.length,
      id: a.id, reference: a.reference, name: `${a.student.lastName}, ${a.student.firstName}`, country: a.stay.country, stayType: a.stay.type, status: a.status,
      failed: Boolean(a.flow?.failed), problem: a.flow?.error?.message ?? null,
      source: a.source, submittedAt: a.submittedAt ?? null, updatedAt: a.updatedAt, blockers: r.blockers, warnings: r.warnings, estimateMonthly: estimate(a, now()).monthly,
      assignedTo: a.assignedTo ? { id: a.assignedTo.id, name: a.assignedTo.name } : null, team: a.assignedTeam ?? null, waitingAt: liveDef()?.nodes.find((n) => n.id === a.flow?.waiting)?.kind ?? null,
      autoChecked: a.runs?.length ? { at: a.runs.at(-1)!.finishedAt, status: a.runs.at(-1)!.status } : null,
    };
  };

  app.get<{ Querystring: { status?: string } }>("/office/cases", async (req) =>
    store.list().filter((a) => a.status !== "draft" && (!req.query.status || a.status === req.query.status)).sort((x, y) => (y.submittedAt ?? "").localeCompare(x.submittedAt ?? "")).map(summary),
  );

  app.get<{ Params: { id: string } }>("/office/cases/:id", async (req, reply) => {
    const a = store.get(req.params.id);
    return a ? v(a) : notFound(reply);
  });

  app.post<{ Params: { id: string } }>("/office/cases/:id/open", async (req, reply) => {
    const a = store.get(req.params.id);
    return a ? v(open(store, a, now())) : notFound(reply);
  });

  app.post<{ Params: { id: string }; Body: { action?: OfficeAction; message?: string; amount?: number } }>("/office/cases/:id/actions", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const { action, message, amount } = req.body ?? {};
    if (a.status === "approved" || a.status === "rejected") return bad(reply, "This case is already decided.", 409);
    if (a.status === "draft") return bad(reply, "This case has not been submitted.", 409);
    const waitingKind = liveDef()?.nodes.find((n) => n.id === a.flow?.waiting)?.kind;
    if (waitingKind === "review_fields" && (action === "approve" || action === "reject")) return bad(reply, "Check the fields that were read with low confidence first.", 409);
    if (action === "request_info") {
      if (!message?.trim()) return bad(reply, "Please write what is missing.");
    } else if (action === "approve") {
      if (!checksFor(store, a, now()).ready) return bad(reply, "There are open blocking items. Request information first.", 409);
      if (typeof amount !== "number" || amount < 0 || amount > 5000) return bad(reply, "Please enter the monthly amount.");
    } else if (action === "reject") {
      if (!message?.trim()) return bad(reply, "Please give a reason.");
    } else return bad(reply, "Unknown action.");
    const acted = officeAct(store, a, action, { message, amount, by: req.staff?.name ?? "Caseworker" }, now());
    const outcome = action === "approve" ? "approved" : action === "reject" ? "rejected" : "info";
    const def = liveDef();
    return v(def ? withAudit(store, store.put(await resumeRun(def, acted, outcome, engineCtx())), now()) : acted);
  });

  // ---- Explainability: a draft explanation before deciding, the frozen technical record after ----
  app.get<{ Params: { id: string }; Querystring: { outcome?: string; amount?: string; lang?: string } }>("/office/cases/:id/explanation", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const outcome = req.query.outcome === "rejected" ? "rejected" : "approved";
    const lang = req.query.lang === "en" ? "en" : req.query.lang === "de" ? "de" : a.language;
    return { text: draftFor(a, outcome, Number(req.query.amount ?? 0) || 0, lang, now()) };
  });

  app.get<{ Params: { id: string } }>("/office/cases/:id/question-draft", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    return questionDraft(store, a, now());
  });

  app.get<{ Params: { id: string } }>("/office/cases/:id/audit", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    if (!a.decision?.audit) return bad(reply, "This case has no decision yet.", 404);
    const record = { reference: a.reference, application: a.id, decision: { ...a.decision, audit: undefined }, audit: a.decision.audit, history: a.history };
    return reply
      .header("content-disposition", `attachment; filename="audit-${a.reference}.json"`)
      .type("application/json")
      .send(JSON.stringify(record, null, 2));
  });

  app.post("/office/portal/deliver", async (_req, reply) => reply.code(201).send(summary(await runLive(deliverFromPortal(store, now())))));

  app.get("/office/insights", async () => computeInsights(store.list(), now()));

  // ---- Rules: versions, editing, two-person approval -----------------------------------
  const BASE = () => baselineFacts() as unknown as Record<string, unknown>;
  const ruleView = (id: string) => {
    const r = store.rules()[id]!;
    const base = r.draft?.rule ?? r.live?.rule ?? RULES.find((x) => x.id === id)!;
    return {
      id,
      title: base.title,
      scope: base.scope,
      status: r.draft && r.live ? "changed" : r.draft ? "draft" : r.paused ? "paused" : "live",
      paused: r.paused,
      live: r.live ? { ...r.live, tests: runRuleTests(r.live.rule, BASE()) } : null,
      draft: r.draft ? { ...r.draft, tests: runRuleTests(r.draft.rule, BASE()) } : null,
      history: r.history,
      usedIn: !r.live ? [] : Object.values(store.processes()).flatMap((p) => {
        const d = p.live;
        if (!d) return [];
        const ids = processRuleIds(d);
        return ids === null || ids.includes(id) ? [{ catalogId: d.catalogId, name: d.name }] : [];
      }),
    };
  };

  app.get("/office/rules", async () => Object.keys(store.rules()).map(ruleView));

  app.put<{ Params: { id: string }; Body: { title?: Bilingual; plain?: Bilingual; fix?: Bilingual; severity?: "blocker" | "warning"; when?: Condition[]; pass?: Condition[]; tests?: { name: string; expectPass: boolean }[] } }>(
    "/office/rules/:id/draft",
    async (req, reply) => {
      const r = store.rules()[req.params.id];
      if (!r) return notFound(reply);
      const base = r.draft?.rule ?? r.live?.rule ?? RULES.find((x) => x.id === req.params.id)!;
      const body = req.body ?? {};
      const known = new Set(factCatalog(allTemplates(store)).map((f) => f.path));
      const lines = [...(body.when ?? []), ...(body.pass ?? [])];
      const OPS = ["present", "absent", "eq", "ne", "gte", "lte"];
      if (!body.pass?.length) return bad(reply, "A rule needs at least one condition that must hold.");
      for (const c of lines) {
        if (!known.has(c.path) || !OPS.includes(c.op) || (c.valueRef && !known.has(c.valueRef))) return bad(reply, `Unknown condition: ${c.path}`);
      }
      const text = (x: Bilingual | undefined, fallback: Bilingual): Bilingual => ({ de: String(x?.de ?? fallback.de).slice(0, 600), en: String(x?.en ?? fallback.en).slice(0, 600) });
      const tests = base.tests.map((tc) => ({ ...tc, expectPass: body.tests?.find((x) => x.name === tc.name)?.expectPass ?? tc.expectPass }));
      const rule = {
        ...base,
        version: (r.live?.rule.version ?? base.version - 1) + 1,
        title: text(body.title, base.title),
        plain: text(body.plain, base.plain),
        fix: text(body.fix, base.fix),
        severity: body.severity === "warning" ? "warning" : body.severity === "blocker" ? "blocker" : base.severity,
        when: toCheck(body.when ?? []),
        pass: toCheck(body.pass)!,
        tests,
        draftedByAi: false,
      } as typeof base;
      store.setRule(req.params.id, { ...r, draft: { rule, author: req.staff!.name, createdAt: now().toISOString() } });
      return ruleView(req.params.id);
    },
  );

  /** A new office rule. It starts as a draft that a second person has to approve, like every change. */
  app.post<{ Body: { title?: Bilingual; plain?: Bilingual; fix?: Bilingual; severity?: "blocker" | "warning"; when?: Condition[]; pass?: Condition[] } }>("/office/rules", async (req, reply) => {
    const body = req.body ?? {};
    const known = new Set(factCatalog(allTemplates(store)).map((f) => f.path));
    const OPS = ["present", "absent", "eq", "ne", "gte", "lte"];
    const clean = (x: Bilingual | undefined) => ({ de: String(x?.de ?? "").trim().slice(0, 600), en: String(x?.en ?? "").trim().slice(0, 600) });
    const title = clean(body.title);
    const plain = clean(body.plain);
    const fix = clean(body.fix);
    if (!title.de || !title.en) return bad(reply, "Please name the rule in German and English.");
    if (!plain.de || !plain.en) return bad(reply, "Please describe the rule in plain language, in German and English.");
    if (!fix.de || !fix.en) return bad(reply, "Please write what the student sees when the rule fails, in German and English.");
    if (!body.pass?.length) return bad(reply, "A rule needs at least one condition that must hold.");
    for (const c of [...(body.when ?? []), ...body.pass]) {
      if (!known.has(c.path) || !OPS.includes(c.op) || (c.valueRef && !known.has(c.valueRef))) return bad(reply, `Unknown condition: ${c.path}`);
    }
    if (Object.values(store.rules()).some((r) => (r.draft?.rule ?? r.live?.rule)?.title.en.toLowerCase() === title.en.toLowerCase())) return bad(reply, "A rule with this name already exists.", 409);
    let n = Object.keys(store.rules()).filter((k) => k.startsWith("R-OFFICE-")).length + 1;
    while (store.rules()[`R-OFFICE-${String(n).padStart(2, "0")}`]) n++;
    const id = `R-OFFICE-${String(n).padStart(2, "0")}`;
    // Sample cases are made from the rule itself: a complete application passes, and when the first condition is "is present", leaving it out must fail.
    const first = body.pass[0]!;
    const tests = [{ name: "Complete application", facts: {}, expectPass: true }];
    if (first.op === "present") {
      // "docs.x.sig.y" becomes { docs: { x: { sig: { y: false } } } }
      const facts = first.path.split(".").reduceRight<unknown>((inner, key, i, all) => (i === all.length - 1 ? { [key]: false } : { [key]: inner }), undefined) as Record<string, unknown>;
      tests.push({ name: "Without the required item", facts, expectPass: false });
    }
    const doc = first.path.startsWith("docs.") ? first.path.split(".")[1] : undefined;
    const rule = {
      id,
      version: 1,
      scope: "office",
      title,
      plain,
      source: { label: "Local rule of the office", url: "" },
      when: toCheck(body.when ?? []),
      pass: toCheck(body.pass)!,
      severity: body.severity === "warning" ? "warning" : "blocker",
      fix,
      documentKind: doc,
      tests,
    } as unknown as Rule;
    store.setRule(id, { live: null, paused: false, draft: { rule, author: req.staff!.name, createdAt: now().toISOString() }, history: [] });
    return reply.code(201).send(ruleView(id));
  });

  app.post<{ Params: { id: string } }>("/office/rules/:id/approve", async (req, reply) => {
    const r = store.rules()[req.params.id];
    if (!r) return notFound(reply);
    if (!r.draft) {
      if (!r.paused) return bad(reply, "There is nothing to approve.", 409);
      store.setRule(req.params.id, { ...r, paused: false });
      return ruleView(req.params.id);
    }
    // Two-person rule: whoever wrote a change cannot approve it.
    if (r.draft.author === req.staff!.name) return bad(reply, "You wrote this change. Another person has to approve it.", 409);
    if (runRuleTests(r.draft.rule, BASE()).some((x) => !x.ok)) return bad(reply, "Not all sample cases pass. The rule cannot be approved.", 409);
    const approved = { ...r.draft, approvedBy: req.staff!.name, approvedAt: now().toISOString() };
    store.setRule(req.params.id, { live: approved, paused: false, draft: undefined, history: r.live ? [...r.history, r.live] : r.history });
    return ruleView(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/office/rules/:id/discard", async (req, reply) => {
    const r = store.rules()[req.params.id];
    if (!r?.draft) return notFound(reply);
    if (!r.live) {
      // A brand-new office rule that was never approved can be withdrawn completely; federal rules cannot be removed.
      if (r.draft.rule.scope !== "office" || RULES.some((x) => x.id === req.params.id)) return bad(reply, "This rule has no approved version yet. Change it instead of discarding.", 409);
      store.deleteRule(req.params.id);
      return { id: req.params.id, deleted: true };
    }
    store.setRule(req.params.id, { ...r, draft: undefined });
    return ruleView(req.params.id);
  });

  app.post<{ Params: { id: string } }>("/office/rules/:id/revoke", async (req, reply) => {
    const r = store.rules()[req.params.id];
    if (!r) return notFound(reply);
    store.setRule(req.params.id, { ...r, paused: true });
    return ruleView(req.params.id);
  });

  // ---- What needs the signed-in person ---------------------------------------------
  app.get("/office/todo", async (req) => {
    const me = req.staff!;
    const builder = me.canBuild || me.isAdmin;
    const owner = me.canApproveTemplates || me.isAdmin;
    const rules = Object.values(store.rules());
    const used = new Set(Object.values(store.processes()).flatMap((p) => [...(p.live?.inputs ?? []), ...(p.draft?.inputs ?? [])]).filter((i) => i.type === "document").map((i) => i.ref));
    return {
      rulesToApprove: builder ? rules.filter((r) => r.draft && r.draft.author !== me.name).length : 0,
      myRuleDrafts: rules.filter((r) => r.draft?.author === me.name).length,
      proposalsToDecide: owner ? store.proposals().filter((p) => p.status === "submitted").length : 0,
      myProposals: store.proposals().filter((p) => p.proposedBy === me.name && (p.status === "draft" || p.status === "rejected")).length,
      templatesToCheck: owner ? allTemplates(store).filter((t) => !store.config().templateChecks[t.id] && (t.source === "accepted" || used.has(t.id))).length : 0,
      processDrafts: builder ? Object.values(store.processes()).filter((p) => p.draft).length : 0,
      attention: watcher.attentionFor(me),
    };
  });

  app.get("/office/config", async () => ({ config: store.config(), documentTypes: allSpecs(store).map((s) => ({ kind: s.kind, title: s.title, fields: s.fields.map(([key, label]) => ({ key, label })), signatures: s.sigs.map(([key, label]) => ({ key, label })) })) }));

  app.put<{ Body: { slaDays?: number; languages?: Lang[] } }>("/office/config", async (req) => {
    const c = store.config();
    store.setConfig({ ...c, slaDays: Math.min(60, Math.max(1, Number(req.body?.slaDays) || c.slaDays)), languages: req.body?.languages?.length ? req.body.languages : c.languages });
    return store.config();
  });

  app.post<{ Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/office/inputs/extract", async (req, reply) => {
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    const { kind, extraction } = extractDocument(r.file!.content, r.file!.mimeType, allSpecs(store));
    return { kind, extraction };
  });

  app.post<{ Body: { kind?: DocumentKind; fields?: string[] } }>("/office/inputs/confirm", async (req, reply) => {
    const { kind, fields } = req.body ?? {};
    if (!kind || !allSpecs(store).some((x) => x.kind === kind) || !Array.isArray(fields)) return bad(reply, "Missing document type or fields.");
    const c = store.config();
    store.setConfig({ ...c, expectedInputs: { ...c.expectedInputs, [kind]: { fields, confirmedAt: now().toISOString() } } });
    return store.config();
  });


  // ---- Document reading: methods, settings, human review ---------------------------
  app.get("/office/extraction", async () => ({
    methods: methodsInfo(),
    config: { defaultMethod: store.config().defaultMethod, byType: store.config().extraction },
    defaultMinConfidence: DEFAULT_MIN_CONFIDENCE,
    aiKey: aiAvailable(),
  }));

  app.put<{ Body: { kind?: DocumentKind | "default"; method?: ExtractionMethod; minConfidence?: number } }>("/office/extraction", async (req, reply) => {
    const { kind, method, minConfidence } = req.body ?? {};
    if (!method || !methodsInfo().some((m) => m.id === method)) return bad(reply, "Unknown method.");
    const c = store.config();
    if (kind === "default") store.setConfig({ ...c, defaultMethod: method });
    else if (kind && allSpecs(store).some((x) => x.kind === kind)) {
      const min = Math.min(1, Math.max(0.3, Number(minConfidence) || DEFAULT_MIN_CONFIDENCE));
      store.setConfig({ ...c, extraction: { ...c.extraction, [kind]: { method, minConfidence: min } } });
      logTemplate(kind, req.staff!.name, `Reading set to ${method}, review below ${Math.round(min * 100)} %`);
    } else return bad(reply, "Unknown document type.");
    return { config: { defaultMethod: store.config().defaultMethod, byType: store.config().extraction } };
  });

  /** A person checks the fields that were read with low confidence, corrects them and confirms. */
  app.post<{ Params: { id: string }; Body: { docId?: string; fields?: Record<string, string> } }>("/office/cases/:id/review", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const doc = a.documents.find((d) => d.id === req.body?.docId);
    if (!doc) return notFound(reply);
    const edits = req.body?.fields ?? {};
    const fields = { ...doc.extraction.fields };
    const confidence = { ...(doc.extraction.confidence ?? {}) };
    for (const [k, val] of Object.entries(edits)) {
      if (!(k in fields)) continue;
      fields[k] = String(val).slice(0, 200);
      confidence[k] = 1; // confirmed by a person
    }
    const still = Object.values(confidence).some((x) => x < (store.config().extraction[doc.kind]?.minConfidence ?? DEFAULT_MIN_CONFIDENCE));
    const updated = { ...a, documents: a.documents.map((d) => (d.id === doc.id ? { ...d, extraction: { ...d.extraction, fields, confidence, needsReview: still, note: "Checked by " + (req.staff?.name ?? "staff") } } : d)) };
    store.put(updated);
    const open = updated.documents.some((d) => d.extraction.needsReview);
    const def = liveDef();
    const next = open || !def ? updated : await resumeRun(def, updated, "confirmed", engineCtx());
    return v(store.put(next));
  });


  // ---- Required information (custom questions of the live process) --------------------
  app.put<{ Params: { id: string }; Body: { key?: string; value?: string } }>("/applications/:id/info", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    if (!EDITABLE.includes(a.status)) return bad(reply, "Application can no longer be edited.", 409);
    const live = store.process(DEFAULT_CATEGORY)?.live;
    const q = live?.inputs.find((i) => i.type === "info" && i.question && i.ref === req.body?.key);
    if (!q) return bad(reply, "Unknown question.");
    const value = String(req.body?.value ?? "").slice(0, 300);
    if (q.question!.type === "yesno" && value !== "" && value !== "yes" && value !== "no") return bad(reply, "Please answer yes or no.");
    return v(store.put({ ...a, info: { ...(a.info ?? {}), [q.ref]: value }, updatedAt: now().toISOString() }));
  });

  // ---- Templates and proposals --------------------------------------------------------
  const canApprove = (s: { isAdmin: boolean; canApproveTemplates?: boolean } | null) => Boolean(s && (s.isAdmin || s.canApproveTemplates));
  const canPropose = (s: { isAdmin: boolean; canBuild: boolean } | null) => Boolean(s && (s.isAdmin || s.canBuild));
  const slug = (x: string) => x.toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

  app.get("/office/templates", async (req, reply) => {
    if (!canApprove(req.staff) && !canPropose(req.staff)) return bad(reply, "You do not have access to templates.", 403);
    const cfg = store.config();
    return {
      templates: allTemplates(store).map((t) => ({
        ...t,
        extraction: cfg.extraction[t.id] ?? { method: cfg.defaultMethod, minConfidence: DEFAULT_MIN_CONFIDENCE },
        check: cfg.templateChecks[t.id] ?? null,
        usedIn: Object.entries(store.processes()).filter(([, p]) => [...(p.live?.inputs ?? []), ...(p.draft?.inputs ?? [])].some((i) => i.type === "document" && i.ref === t.id)).map(([catalogId, p]) => ({ catalogId, name: (p.live ?? p.draft)?.name ?? catalogId })),
        log: cfg.templateLog.filter((l) => l.templateId === t.id).slice(-12).reverse(),
      })),
      proposals: [...store.proposals()].sort((a, b) => b.proposedAt.localeCompare(a.proposedAt)),
      canApprove: canApprove(req.staff),
      canPropose: canPropose(req.staff),
    };
  });

  const cleanFields = (xs: unknown): TemplateField[] | null => {
    if (!Array.isArray(xs) || xs.length === 0 || xs.length > 40) return null;
    const seen = new Set<string>();
    const out: TemplateField[] = [];
    for (const x of xs as TemplateField[]) {
      const key = String(x.key ?? "").trim();
      const label = String(x.label ?? "").trim().slice(0, 120);
      if (!/^[a-z0-9_]{1,40}$/.test(key) || !label || seen.has(key)) return null;
      seen.add(key);
      out.push({ key, label, type: FIELD_TYPES.includes(x.type) ? x.type : "text", required: x.required !== false });
    }
    return out;
  };

  const proposalFromBody = (body: Record<string, unknown>, base: Partial<TemplateProposal>): TemplateProposal | string => {
    const name = String(body.name ?? "").trim().slice(0, 120);
    const title = String(body.title ?? "").trim().slice(0, 200);
    const fields = cleanFields(body.fields);
    if (!name) return "Please give the template a name.";
    if (!title) return "Please enter the title as printed on the document. The reader recognises the form by it.";
    if (!fields) return "Please list the fields (unique keys, a label each).";
    const clash = allTemplates(store).some((t) => t.title === title) || store.proposals().some((p) => p.id !== base.id && p.title === title && (p.status === "submitted" || p.status === "accepted"));
    if (clash) return "A template or a pending proposal with this title already exists.";
    const providedBy = ["student", "parents", "office", "third_party"].includes(String(body.providedBy)) ? (body.providedBy as TemplateProposal["providedBy"]) : "student";
    const category = ["official_form", "study", "work", "money", "insurance", "office"].includes(String(body.category)) ? (body.category as TemplateProposal["category"]) : "official_form";
    const signatures = Array.isArray(body.signatures) ? (body.signatures as { key: string; label: string }[]).slice(0, 8).filter((x) => /^[a-z0-9_]{1,40}$/.test(String(x.key)) && String(x.label ?? "").trim()).map((x) => ({ key: String(x.key), label: String(x.label).trim().slice(0, 120) })) : [];
    return {
      id: base.id ?? randomBytes(8).toString("hex"),
      status: base.status ?? "draft",
      proposedBy: base.proposedBy ?? "",
      proposedAt: base.proposedAt ?? now().toISOString(),
      formblatt: body.formblatt ? String(body.formblatt).trim().slice(0, 40) : undefined,
      name, title, purpose: String(body.purpose ?? "").trim().slice(0, 400), providedBy, category, fields, signatures,
      sampleFilename: body.sampleFilename ? String(body.sampleFilename).slice(0, 120) : undefined,
    };
  };

  /** Suggests fields from a sample document. A heuristic stand-in for an AI suggestion: it reads "label: value" lines. */
  app.post<{ Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/office/templates/proposals/suggest", async (req, reply) => {
    if (!canPropose(req.staff)) return bad(reply, "Only process designers can propose templates.", 403);
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    if (r.file!.mimeType !== "application/pdf") return bad(reply, "Please upload a PDF.", 422);
    const s = suggestTemplateFromLines(readPdfLines(r.file!.content));
    if (!s.title || s.fields.length === 0) return bad(reply, "We could not find fields in this document. You can enter them by hand.", 422);
    return { ...s, sampleFilename: r.file!.filename };
  });

  app.post<{ Body: Record<string, unknown> & { submit?: boolean } }>("/office/templates/proposals", async (req, reply) => {
    if (!canPropose(req.staff)) return bad(reply, "Only process designers can propose templates.", 403);
    const p = proposalFromBody(req.body ?? {}, { proposedBy: req.staff!.name, status: req.body?.submit ? "submitted" : "draft" });
    if (typeof p === "string") return bad(reply, p);
    store.putProposal(p);
    return reply.code(201).send(p);
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> & { submit?: boolean } }>("/office/templates/proposals/:id", async (req, reply) => {
    const old = store.proposals().find((x) => x.id === req.params.id);
    if (!old) return notFound(reply);
    if (old.proposedBy !== req.staff!.name || !(old.status === "draft" || old.status === "rejected")) return bad(reply, "Only the author can change a draft or a rejected proposal.", 409);
    const p = proposalFromBody(req.body ?? {}, { ...old, status: req.body?.submit ? "submitted" : "draft", decidedBy: undefined, decidedAt: undefined, decisionNote: undefined });
    if (typeof p === "string") return bad(reply, p);
    store.putProposal(p);
    return p;
  });

  app.post<{ Params: { id: string }; Body: { method?: ExtractionMethod; minConfidence?: number } }>("/office/templates/proposals/:id/accept", async (req, reply) => {
    if (!canApprove(req.staff)) return bad(reply, "Only the extractor owner can accept proposals.", 403);
    const p = store.proposals().find((x) => x.id === req.params.id);
    if (!p) return notFound(reply);
    if (p.status !== "submitted") return bad(reply, "Only submitted proposals can be accepted.", 409);
    const method = req.body?.method;
    if (!method || !methodsInfo().some((m) => m.id === method)) return bad(reply, "Please choose how this template is extracted.");
    let id = `tpl-${slug(p.name) || "form"}`;
    for (let n = 2; allTemplates(store).some((t) => t.id === id); n++) id = `tpl-${slug(p.name)}-${n}`;
    store.addTemplate({ id, category: p.category ?? "official_form", formblatt: p.formblatt, name: { de: p.name, en: p.name }, title: p.title, purpose: { de: p.purpose, en: p.purpose }, providedBy: p.providedBy, fields: p.fields, signatures: p.signatures, source: "accepted" });
    const c = store.config();
    store.setConfig({ ...c, extraction: { ...c.extraction, [id]: { method, minConfidence: Math.min(1, Math.max(0.3, Number(req.body?.minConfidence) || DEFAULT_MIN_CONFIDENCE)) } } });
    logTemplate(id, req.staff!.name, `Accepted from the proposal by ${p.proposedBy}; read with ${method}`);
    const done: TemplateProposal = { ...p, status: "accepted", decidedBy: req.staff!.name, decidedAt: now().toISOString(), templateId: id };
    store.putProposal(done);
    return done;
  });

  app.post<{ Params: { id: string }; Body: { comment?: string } }>("/office/templates/proposals/:id/reject", async (req, reply) => {
    if (!canApprove(req.staff)) return bad(reply, "Only the extractor owner can reject proposals.", 403);
    const p = store.proposals().find((x) => x.id === req.params.id);
    if (!p) return notFound(reply);
    if (p.status !== "submitted") return bad(reply, "Only submitted proposals can be rejected.", 409);
    if (!req.body?.comment?.trim()) return bad(reply, "Please say what should change.");
    const done: TemplateProposal = { ...p, status: "rejected", decidedBy: req.staff!.name, decidedAt: now().toISOString(), decisionNote: req.body.comment.trim().slice(0, 400) };
    store.putProposal(done);
    return done;
  });


  const logTemplate = (templateId: string, by: string, text: string) => {
    const c = store.config();
    store.setConfig({ ...c, templateLog: [...c.templateLog, { templateId, at: now().toISOString(), by, text }].slice(-300) });
  };

  /** Reads a sample with the template's own reading method and shows what came out. Nothing is stored. */
  app.post<{ Params: { id: string }; Body: { filename?: string; mimeType?: string; dataBase64?: string } }>("/office/templates/:id/test", async (req, reply) => {
    const t = allTemplates(store).find((x) => x.id === req.params.id);
    if (!t) return notFound(reply);
    const r = readFile(req.body);
    if ("error" in r) return bad(reply, r.error!);
    const read = await readFor(store, r.file!.content, r.file!.mimeType);
    return { ...read, matches: read.kind === t.id, expected: t.fields.map((f) => f.key) };
  });

  app.post<{ Params: { id: string } }>("/office/templates/:id/confirm", async (req, reply) => {
    const t = allTemplates(store).find((x) => x.id === req.params.id);
    if (!t) return notFound(reply);
    const c = store.config();
    store.setConfig({ ...c, templateChecks: { ...c.templateChecks, [t.id]: { confirmedAt: now().toISOString(), confirmedBy: req.staff!.name } } });
    logTemplate(t.id, req.staff!.name, "Tested with a sample and confirmed");
    return { ok: true };
  });

  // ---- Sample documents (for the demo) ------------------------------------
  const langOf = (q: { lang?: string } | undefined): "de" | "en" => (q?.lang === "de" ? "de" : "en");
  const sampleFiles = (setId: string, lang: "de" | "en") => {
    const set = SAMPLE_SETS.find((s) => s.id === setId);
    if (!set) return null;
    const person = getPerson(set.person, now());
    // The live demo's follow-up upload is the parents' documents.
    if (set.id === "tim") return { set, docs: sampleDocuments(person, set.defects, lang), fixes: sampleDocuments(person, [], lang).filter((d) => PARENT_KINDS.includes(d.kind as DocumentKind)) };
    return { set, docs: sampleDocuments(person, set.defects, lang), fixes: Object.values(fixDocuments(person, lang)) };
  };

  app.get<{ Querystring: { lang?: string } }>("/samples", async (req) => {
    const lang = langOf(req.query);
    return {
    sets: SAMPLE_SETS.map((s) => {
      const f = sampleFiles(s.id, lang)!;
      const item = (d: { kind: string; filename: string }) => ({ name: d.filename, kind: d.kind, audience: PARENT_KINDS.includes(d.kind as DocumentKind) ? "parents" : "student" });
      const extras = s.id === "mira" ? [{ name: formblatt8(getPerson("mira", now()), lang).filename, kind: "fb08", audience: "student" }] : [];
      return { id: s.id, title: s.title, note: s.note, docs: f.docs.map(item), fixes: f.fixes.map(item), extras };
    }),
    letter: sampleLetter(getPerson("noah", now())).filename,
    proposal: proposalSample(lang).filename,
    };
  });

  app.get<{ Params: { set: string; folder: string; name: string }; Querystring: { lang?: string } }>("/samples/files/:set/:folder/:name", async (req, reply) => {
    const lang = langOf(req.query);
    let file: { filename: string; content: Buffer } | undefined;
    if (req.params.set === "letter") file = sampleLetter(getPerson("noah", now()));
    else if (req.params.set === "proposal") file = proposalSample(lang);
    else if (req.params.folder === "extras") file = formblatt8(getPerson("mira", now()), lang);
    else {
      const f = sampleFiles(req.params.set, lang);
      file = (req.params.folder === "fixes" ? f?.fixes : f?.docs)?.find((d) => d.filename === req.params.name);
    }
    if (!file) return notFound(reply);
    return reply.header("Content-Type", "application/pdf").header("Content-Disposition", `inline; filename="${file.filename}"`).send(file.content);
  });


  // ---- Staff and access -------------------------------------------------------
  app.get("/staff/accounts", async () => store.staff().map(({ id, name, title }) => ({ id, name, title })));
  app.post<{ Body: { staffId?: string } }>("/staff/login", async (req, reply) => {
    const member = store.staff().find((m) => m.id === req.body?.staffId);
    if (!member) return bad(reply, "Unknown account.", 401);
    const token = randomBytes(18).toString("hex");
    store.login(member.id, token);
    return { token, staff: member };
  });
  app.get("/staff/me", async (req) => req.staff);
  app.post("/staff/logout", async (req) => {
    const t = req.headers["x-staff-token"];
    if (typeof t === "string") store.logout(t);
    return { ok: true };
  });
  app.get("/office/staff", async () => store.staff());

  // ---- Who handles which case: the office-wide letter table ----
  app.get("/office/assignment", async () => {
    const assignment = store.assignment();
    return { assignment, caseworkers: store.staff().filter((m) => m.isCaseworker).map((m) => ({ id: m.id, name: m.name, title: m.title })), staff: store.staff().filter((m) => !m.isOversight).map((m) => ({ id: m.id, name: m.name })), problems: checkAssignment(assignment) };
  });
  app.put<{ Body: { assignment?: OfficeAssignment } }>("/office/assignment", async (req, reply) => {
    const a = req.body?.assignment;
    if (!a || !Array.isArray(a.ranges)) return bad(reply, "Missing table.");
    const people = new Set(store.staff().filter((m) => m.isCaseworker).map((m) => m.id));
    const all = new Set(store.staff().filter((m) => !m.isOversight).map((m) => m.id));
    const ranges = a.ranges.map((r) => ({ from: String(r.from ?? "").toUpperCase().slice(0, 1), to: String(r.to ?? "").toUpperCase().slice(0, 1), staffId: String(r.staffId ?? "") }));
    if (ranges.some((r) => !people.has(r.staffId))) return bad(reply, "Only caseworkers can take cases.");
    const away: Record<string, string> = {};
    for (const [id, sub] of Object.entries(a.away ?? {})) if (people.has(id) && all.has(sub) && sub !== id) away[id] = sub;
    if (!all.has(a.fallbackId)) return bad(reply, "Pick who takes cases that match no letter.");
    const next: OfficeAssignment = { ranges, away, fallbackId: a.fallbackId };
    const problems = checkAssignment(next);
    if (problems.invalid.length) return bad(reply, `Check these letters: ${problems.invalid.join(", ")}.`);
    if (problems.overlaps.length) return bad(reply, `These letters are given to two people: ${problems.overlaps.join(", ")}.`);
    store.setAssignment(next);
    return { assignment: next, problems };
  });
  app.post<{ Params: { id: string }; Body: { staffId?: string } }>("/office/cases/:id/assign", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const me = req.staff!;
    if (!me.isAdmin && !me.isCaseworker) return bad(reply, "Only caseworkers and administrators can reassign cases.", 403);
    const to = store.staff().find((m) => m.id === req.body?.staffId && m.isCaseworker);
    if (!to) return bad(reply, "Pick a caseworker.");
    const at = now().toISOString();
    return v(store.put({ ...a, assignedTo: { id: to.id, name: to.name, via: "manual", at }, updatedAt: at, history: [...a.history, { at, kind: "assigned", text: `${to.name} (by ${me.name})` }] }));
  });
  app.post<{ Body: { name?: string; title?: string; isCaseworker?: boolean; canBuild?: boolean; canApproveTemplates?: boolean } }>("/office/staff", async (req, reply) => {
    const name = (req.body?.name ?? "").trim().slice(0, 60);
    const title = (req.body?.title ?? "").trim().slice(0, 80);
    if (!name) return bad(reply, "Please enter a name.");
    const base = `s-${name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "person"}`;
    let id = base;
    for (let i = 2; store.staff().some((m) => m.id === id); i++) id = `${base}-${i}`;
    const member: StaffMember = { id, name, title: title || "Caseworker", isAdmin: false, canBuild: Boolean(req.body?.canBuild), isCaseworker: Boolean(req.body?.isCaseworker), ...(req.body?.canApproveTemplates ? { canApproveTemplates: true } : {}) };
    store.addStaff(member);
    return reply.code(201).send(store.staff());
  });
  app.put<{ Params: { id: string }; Body: { canBuild?: boolean; canApproveTemplates?: boolean; isCaseworker?: boolean } }>("/office/staff/:id", async (req, reply) => {
    const m = store.staff().find((x) => x.id === req.params.id);
    if (!m) return notFound(reply);
    if (req.body?.isCaseworker === false && store.assignment().ranges.some((r) => r.staffId === m.id)) return bad(reply, `${m.name} is still in the table of who gets which case. Remove them there first.`, 409);
    if (m.isAdmin) return bad(reply, "Administrators always have access.", 409);
    store.setStaff(m.id, {
      ...(req.body?.isCaseworker !== undefined ? { isCaseworker: Boolean(req.body.isCaseworker) } : {}),
      ...(req.body?.canBuild !== undefined ? { canBuild: Boolean(req.body.canBuild) } : {}),
      ...(req.body?.canApproveTemplates !== undefined ? { canApproveTemplates: Boolean(req.body.canApproveTemplates) } : {}),
    });
    return store.staff();
  });

  // ---- Messages to applicants: written and approved once, used by many steps -------------------
  const msgUsedIn = (id: string) =>
    Object.values(store.processes()).flatMap((p) => {
      const d = p.draft ?? p.live;
      return d && d.nodes.some((n) => String(n.config.template ?? "") === id) ? [{ catalogId: d.catalogId, name: d.name }] : [];
    });
  const msgView = (id: string) => {
    const m = store.message(id)!;
    const base = (m.draft ?? m.live)!.tpl;
    return {
      id,
      name: base.name,
      purpose: base.purpose,
      status: m.draft && m.live ? "changed" : m.draft ? "draft" : "live",
      params: paramsOf(base),
      live: m.live,
      draft: m.draft ?? null,
      history: m.history,
      usedIn: msgUsedIn(id),
    };
  };
  const cleanMsg = (b: { name?: string; purpose?: string; subject?: Bilingual; body?: Bilingual } | undefined) => {
    const t = (x: unknown, n: number) => String(x ?? "").trim().slice(0, n);
    const out = { name: t(b?.name, 80), purpose: t(b?.purpose, 200), subject: { de: t(b?.subject?.de, 160), en: t(b?.subject?.en, 160) }, body: { de: t(b?.body?.de, 4000), en: t(b?.body?.en, 4000) } };
    if (!out.name) return "Please give the template a name.";
    if (!out.subject.de || !out.subject.en || !out.body.de || !out.body.en) return "Subject and text are needed in German and in English.";
    return out;
  };
  app.get("/office/messages", async () => Object.keys(store.messages()).map(msgView));
  app.post<{ Body: { name?: string; purpose?: string; subject?: Bilingual; body?: Bilingual } }>("/office/messages", async (req, reply) => {
    const c = cleanMsg(req.body);
    if (typeof c === "string") return bad(reply, c);
    const slug = c.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "message";
    let id = `msg-${slug}`;
    for (let i = 2; store.message(id); i++) id = `msg-${slug}-${i}`;
    store.setMessage(id, { live: null, draft: { tpl: { id, ...c, version: 1 }, author: req.staff!.name, createdAt: now().toISOString() }, history: [] });
    return reply.code(201).send(msgView(id));
  });
  app.put<{ Params: { id: string }; Body: { name?: string; purpose?: string; subject?: Bilingual; body?: Bilingual } }>("/office/messages/:id/draft", async (req, reply) => {
    const m = store.message(req.params.id);
    if (!m) return notFound(reply);
    const c = cleanMsg(req.body);
    if (typeof c === "string") return bad(reply, c);
    store.setMessage(req.params.id, { ...m, draft: { tpl: { id: req.params.id, ...c, version: (m.live?.tpl.version ?? 0) + 1 }, author: req.staff!.name, createdAt: now().toISOString() } });
    return msgView(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/office/messages/:id/approve", async (req, reply) => {
    const m = store.message(req.params.id);
    if (!m?.draft) return notFound(reply);
    if (m.draft.author === req.staff!.name) return bad(reply, "You wrote this version. Another person has to approve it.", 409);
    const approved = { ...m.draft, approvedBy: req.staff!.name, approvedAt: now().toISOString() };
    store.setMessage(req.params.id, { live: approved, draft: undefined, history: m.live ? [...m.history, m.live] : m.history });
    return msgView(req.params.id);
  });
  app.post<{ Params: { id: string } }>("/office/messages/:id/discard", async (req, reply) => {
    const m = store.message(req.params.id);
    if (!m?.draft) return notFound(reply);
    if (!m.live) {
      if (msgUsedIn(req.params.id).length) return bad(reply, "This template is used by a process.", 409);
      store.setMessage(req.params.id, { live: null, history: [] });
      return { id: req.params.id, deleted: true };
    }
    store.setMessage(req.params.id, { ...m, draft: undefined });
    return msgView(req.params.id);
  });

  // ---- The office's connections to its systems ---------------------------------------------------
  const connView = (system: string) => {
    const c = store.connections()[system]!;
    const def = CONNECTORS.find((x) => x.id === system)!;
    const usedIn = Object.values(store.processes()).flatMap((p) => {
      const d = p.live ?? p.draft;
      return d && d.nodes.some((n) => n.kind === "connector" && n.config.system === system) ? [{ catalogId: d.catalogId, name: d.name }] : [];
    });
    return { ...c, name: def.name, actions: def.actions, usedIn, owner: "The office (administrators)" };
  };
  app.get("/office/connections", async () => CONNECTORS.map((c) => connView(c.id)));
  app.put<{ Params: { system: string }; Body: { enabled?: boolean; mode?: "sandbox" | "live" } }>("/office/connections/:system", async (req, reply) => {
    const c = store.connections()[req.params.system];
    if (!c) return notFound(reply);
    store.setConnection({ ...c, ...(req.body?.enabled !== undefined ? { enabled: Boolean(req.body.enabled) } : {}), ...(req.body?.mode === "sandbox" || req.body?.mode === "live" ? { mode: req.body.mode } : {}) });
    return connView(req.params.system);
  });
  app.post<{ Params: { system: string } }>("/office/connections/:system/test", async (req, reply) => {
    const c = store.connections()[req.params.system];
    if (!c) return notFound(reply);
    store.setConnection({ ...c, lastTest: { at: now().toISOString(), by: req.staff!.name, ok: c.enabled } });
    return connView(req.params.system);
  });

  // ---- Process builder ------------------------------------------------------------
  /** Every process belongs to one entry of the central process catalogue. */
  const FIELD_TYPES: FieldType[] = ["text", "number", "date", "yesno"];
  const cleanCondition = (w: unknown): InputCondition | undefined => {
    const c = w as { kind?: string; value?: string; key?: string; equals?: string; not?: boolean } | undefined;
    if (c?.kind === "stay_type" && (c.value === "study" || c.value === "internship")) return { kind: "stay_type", value: c.value };
    if (c?.kind === "tuition") return { kind: "tuition" };
    if (c?.kind === "info" && c.key && typeof c.equals === "string") return { kind: "info", key: String(c.key).slice(0, 60), equals: c.equals.slice(0, 60), ...(c.not === true ? { not: true } : {}) };
    return undefined;
  };
  const cleanInputs = (xs: unknown): ProcessInput[] =>
    Array.isArray(xs)
      ? (xs as ProcessInput[]).slice(0, 60).map((i) => {
          const when = cleanCondition(i.when);
          const q = i.question;
          return {
            id: String(i.id).slice(0, 80),
            type: i.type === "info" ? "info" : "document",
            ref: String(i.ref).slice(0, 80),
            required: Boolean(i.required),
            ...(when ? { when } : {}),
            ...(q ? { question: { label: { de: String(q.label?.de ?? "").slice(0, 200), en: String(q.label?.en ?? "").slice(0, 200) }, type: FIELD_TYPES.includes(q.type) ? q.type : "text", ...(q.help ? { help: { de: String(q.help.de ?? "").slice(0, 300), en: String(q.help.en ?? "").slice(0, 300) } } : {}) } } : {}),
          };
        })
      : [];
  const cleanTests = (tests: unknown): ProcessTest[] =>
    Array.isArray(tests)
      ? (tests as ProcessTest[]).slice(0, 30).map((t) => ({
          id: String(t.id ?? randomUUID()).slice(0, 60),
          name: String(t.name ?? "Test").slice(0, 120),
          sample: ["incomplete", "complete", "internship", "unclear"].includes(t.sample) ? t.sample : "complete",
          ...(t.decision && ["approved", "rejected", "info", "confirmed"].includes(t.decision) ? { decision: t.decision } : {}),
          expect: { visits: Array.isArray(t.expect?.visits) ? t.expect.visits.map((x) => String(x).slice(0, 80)).slice(0, 60) : [], ...(t.expect && "waitingAt" in t.expect ? { waitingAt: t.expect.waitingAt === null ? null : String(t.expect.waitingAt ?? "").slice(0, 80) } : {}) },
        }))
      : [];
  const cleanDef = (def: ProcessDef | undefined, by: string, version: number): ProcessDef | null => {
    if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges) || def.nodes.length > 80 || def.edges.length > 200) return null;
    if (!isCatalogVariant(def.catalogId)) return null;
    return {
      id: String(def.id ?? def.catalogId).slice(0, 80),
      catalogId: def.catalogId,
      name: String(def.name ?? "Process").slice(0, 120),
      version,
      updatedAt: now().toISOString(),
      updatedBy: by,
      inputs: cleanInputs(def.inputs),
      ...(def.owner ? { owner: String(def.owner).slice(0, 80) } : {}),
      ...(def.changeNote ? { changeNote: String(def.changeNote).slice(0, 400) } : {}),
      tests: cleanTests(def.tests),
      nodes: def.nodes.map((n) => ({
        id: String(n.id),
        kind: n.kind,
        ...(typeof n.name === "string" ? { name: n.name.slice(0, 80) } : {}),
        ...(typeof n.purpose === "string" && n.purpose ? { purpose: n.purpose.slice(0, 200) } : {}),
        ...(typeof n.comment === "string" && n.comment.trim() ? { comment: n.comment.slice(0, 1200) } : {}),
        ...(n.suggestion && (typeof n.suggestion.name === "string" || typeof n.suggestion.comment === "string")
          ? { suggestion: { ...(typeof n.suggestion.name === "string" ? { name: n.suggestion.name.slice(0, 80) } : {}), ...(typeof n.suggestion.comment === "string" ? { comment: n.suggestion.comment.slice(0, 1200) } : {}), at: String(n.suggestion.at ?? now().toISOString()) } }
          : {}),
        position: { x: Number(n.position?.x) || 0, y: Number(n.position?.y) || 0 },
        config: Object.fromEntries(Object.entries(n.config ?? {}).filter(([, v]) => typeof v === "string" || typeof v === "number")),
      })),
      edges: def.edges.map((e) => ({ id: String(e.id), source: String(e.source), sourceHandle: String(e.sourceHandle), target: String(e.target) })),
    };
  };
  /** Process validation plus a check that every required form is a template the office knows. */
  const inputIssues = (def: ProcessDef) => {
    const known = new Set(allTemplates(store).map((t) => t.id));
    const extra = def.inputs.filter((i) => i.type === "document" && !known.has(i.ref)).map((i) => ({ message: { de: `Die Vorlage „${i.ref}“ ist unbekannt.`, en: `The template “${i.ref}” is unknown.` } }));
    const checks = store.config().templateChecks;
    const unchecked = def.inputs.filter((i) => i.type === "document" && known.has(i.ref) && !checks[i.ref]).map((i) => ({ message: { de: `Die Vorlage „${i.ref}“ wurde noch nicht mit einem Beispiel geprüft und bestätigt.`, en: `The template “${i.ref}” has not been tested with a sample and confirmed yet.` } }));
    extra.push(...unchecked);
    for (const n of def.nodes) {
      const id = String(n.config.template ?? "");
      if (!id) continue;
      const label = n.name ?? n.kind;
      const tpl = store.liveMessage(id);
      if (!tpl) {
        extra.push({ message: { de: `„${label}“: Die Nachrichtenvorlage „${id}“ gibt es nicht oder sie ist nicht freigegeben.`, en: `“${label}”: the message template “${id}” does not exist or has no approved version.` } });
        continue;
      }
      let bound: Record<string, unknown> = {};
      try {
        bound = JSON.parse(String(n.config.params || "{}")) as Record<string, unknown>;
      } catch {
        extra.push({ message: { de: `„${label}“: Die Werte für die Vorlage sind kaputt.`, en: `“${label}”: the values for the template are broken.` } });
      }
      for (const param of paramsOf(tpl)) if (!String(bound[param] ?? "").trim()) extra.push({ message: { de: `„${label}“: Für {${param}} der Vorlage „${tpl.name}“ ist nichts eingesetzt.`, en: `“${label}”: nothing is put into {${param}} of the template “${tpl.name}”.` } });
    }
    return [...validateProcess(def), ...extra];
  };
  const nextVersion = (category: string) => (store.process(category)?.live?.version ?? 0) + 1;

  app.get("/office/processes/list", async () =>
    Object.entries(store.processes()).map(([catalogId, p]) => {
      const d = p.draft ?? p.live;
      return { catalogId, name: d?.name ?? catalogId, liveVersion: p.live?.version ?? null, hasDraft: Boolean(p.draft), steps: d?.nodes.length ?? 0, updatedAt: d?.updatedAt ?? null, updatedBy: d?.updatedBy ?? null, owner: d?.owner ?? null };
    }),
  );

  app.get<{ Querystring: { category?: string } }>("/office/processes", async (req, reply) => {
    const category = req.query.category ?? DEFAULT_CATEGORY;
    const p = store.process(category);
    if (!p) return notFound(reply);
    return { catalogId: category, live: p.live, draft: p.draft ?? null, history: p.history.map(({ version, updatedAt, updatedBy, name }) => ({ version, updatedAt, updatedBy, name })) };
  });

  /** Starts a new process in a catalogue category that has none yet, empty or from a proposal (steps and connections only). */
  app.post<{ Body: { catalogId?: string; name?: string; proposal?: { nodes?: ProcessDef["nodes"]; edges?: ProcessDef["edges"] } } }>("/office/processes/create", async (req, reply) => {
    const { catalogId, name, proposal } = req.body ?? {};
    if (!catalogId || !isCatalogVariant(catalogId)) return bad(reply, "Please choose a category from the process catalogue.");
    if (store.process(catalogId)) return bad(reply, "This office already has a process in this category.", 409);
    const title = catalogVariant(catalogId)!.path.at(-1)!.de;
    const base: ProcessDef = { id: catalogId, catalogId, name: (name ?? "").trim().slice(0, 120) || title, version: 1, updatedAt: now().toISOString(), updatedBy: req.staff!.name, inputs: [], nodes: [{ id: "start", kind: "trigger", position: { x: 0, y: 0 }, config: { source: "any" } }], edges: [] };
    let draft = base;
    if (proposal) {
      const cleaned = cleanDef({ ...base, nodes: proposal.nodes ?? [], edges: proposal.edges ?? [] }, req.staff!.name, 1);
      if (!cleaned || cleaned.nodes.length === 0) return bad(reply, "The proposal cannot be used.");
      draft = cleaned;
    }
    store.setProcess(catalogId, { live: null, draft, history: [] });
    return reply.code(201).send(draft);
  });

  /** A copy of a process in another free category. The copy starts as a draft, never live. */
  app.post<{ Body: { from?: string; catalogId?: string; name?: string } }>("/office/processes/duplicate", async (req, reply) => {
    const { from, catalogId, name } = req.body ?? {};
    const src = from ? store.process(from) : undefined;
    const def = src && (src.draft ?? src.live);
    if (!def) return notFound(reply);
    if (!catalogId || !isCatalogVariant(catalogId)) return bad(reply, "Please choose a category from the process catalogue.");
    if (store.process(catalogId)) return bad(reply, "This office already has a process in this category.", 409);
    const copy: ProcessDef = { ...JSON.parse(JSON.stringify(def)) as ProcessDef, id: catalogId, catalogId, name: (name ?? "").trim().slice(0, 120) || `${def.name} (copy)`, version: 1, updatedAt: now().toISOString(), updatedBy: req.staff!.name };
    delete copy.changeNote;
    store.setProcess(catalogId, { live: null, draft: copy, history: [] });
    return reply.code(201).send(copy);
  });

  /** Removes a process. The one the portal runs cannot be removed. */
  app.post<{ Body: { catalogId?: string } }>("/office/processes/delete", async (req, reply) => {
    const cat = req.body?.catalogId ?? "";
    if (!store.process(cat)) return notFound(reply);
    if (cat === DEFAULT_CATEGORY) return bad(reply, "The process the portal runs cannot be deleted.", 409);
    store.deleteProcess(cat);
    return { ok: true };
  });

  app.put<{ Body: { def?: ProcessDef } }>("/office/processes/draft", async (req, reply) => {
    const cat = req.body?.def?.catalogId ?? "";
    const p = store.process(cat);
    if (!p) return notFound(reply);
    const def = cleanDef(req.body?.def, req.staff!.name, nextVersion(cat));
    if (!def) return bad(reply, "This process cannot be saved.");
    store.setProcess(cat, { ...p, draft: def });
    return def;
  });

  /** Sends a test request for the JSON picker, so a person sees a real answer before choosing fields. */
  app.post<{ Body: { method?: string; url?: string; headers?: Record<string, string>; body?: string } }>("/office/http/try", async (req, reply) => {
    const b = req.body ?? {};
    const method = String(b.method ?? "GET").toUpperCase();
    if (!["GET", "POST", "PUT", "PATCH", "DELETE"].includes(method)) return bad(reply, "Unknown method.");
    try {
      const res = await httpClient({ method, url: String(b.url ?? ""), headers: b.headers ?? {}, ...(method !== "GET" && b.body ? { body: b.body } : {}) });
      return { status: res.status, body: res.body.slice(0, 200_000) };
    } catch (e) {
      return { status: 0, error: e instanceof Error ? e.message : "The call failed." };
    }
  });
  /** AI documentation (simulated): reads names, comments and connections and proposes a name and a comment per step. */
  app.post<{ Body: { def?: ProcessDef } }>("/office/processes/document", async (req, reply) => {
    const def = req.body?.def;
    if (!def || !Array.isArray(def.nodes) || !Array.isArray(def.edges) || def.nodes.length > 80) return bad(reply, "No process.");
    // Its contract (Agent › Contracts, `step_documenter`): it suggests step names and comments, nothing else.
    const allowed = mayWrite("step_documenter", ["step.name", "step.purpose"]);
    if (!allowed.ok) return bad(reply, allowed.reason!, 403);
    return { suggestions: documentProcess(def, now().toISOString()), simulated: true };
  });
  /** What can write a process from a description: the simulated writer always, a live model only when a key is set. */
  app.get("/office/processes/generate/info", async () => ({ live: liveProcessAiAvailable(), model: liveProcessAiAvailable() ? processAiModel() : null }));
  /** A process from a description. Only a proposal: nothing is saved, the builder shows it and the person decides. */
  app.post<{ Body: { description?: string; mode?: string } }>("/office/processes/generate", async (req, reply) => {
    const description = String(req.body?.description ?? "").trim();
    if (description.length < 10) return bad(reply, "Describe the process in a few sentences first.");
    if (description.length > 4000) return bad(reply, "The description is too long (at most 4000 characters).");
    return generateProcessFrom(description, req.body?.mode === "live" ? "live" : "simulated", opts.aiFetch);
  });
  /** Talk about a process: a reply and a proposed change. Nothing is saved or applied here; the page shows it and the person decides. */
  app.post<{ Body: { message?: string; def?: unknown; mode?: string; lang?: string; history?: { role?: string; content?: string }[] } }>("/office/processes/assist", async (req, reply) => {
    const message = String(req.body?.message ?? "").trim();
    if (!message) return bad(reply, "Write what you would like to change.");
    if (message.length > 1500) return bad(reply, "The message is too long (at most 1500 characters).");
    const g = asGraph(req.body?.def);
    if (!g) return bad(reply, "The process could not be read.");
    const history = (req.body?.history ?? []).filter((h) => (h.role === "user" || h.role === "assistant") && typeof h.content === "string").slice(-8).map((h) => ({ role: h.role as "user" | "assistant", content: String(h.content).slice(0, 1500) }));
    return assistProcess(message, g, req.body?.mode === "live" ? "live" : "simulated", req.body?.lang === "de" ? "de" : "en", history, opts.aiFetch);
  });
  app.get("/demo-api/exchange", async () => DEMO_EXCHANGE);
  app.post<{ Body: unknown }>("/demo-api/echo", async (req) => ({ received: req.body ?? null, at: now().toISOString() }));
  app.post<{ Body: { def?: ProcessDef } }>("/office/processes/validate", async (req, reply) => {
    const def = cleanDef(req.body?.def, req.staff!.name, 0);
    return def ? { issues: inputIssues(def) } : bad(reply, "Invalid process.");
  });

  app.post<{ Body: { def?: ProcessDef } }>("/office/processes/publish", async (req, reply) => {
    const cat = req.body?.def?.catalogId ?? "";
    const p = store.process(cat);
    if (!p) return notFound(reply);
    const def = cleanDef(req.body?.def, req.staff!.name, nextVersion(cat));
    if (!def) return bad(reply, "Invalid process.");
    const issues = inputIssues(def);
    if (issues.length) return reply.code(422).send({ error: "The process has open issues.", issues });
    const tests = await runProcessTests(def);
    if (tests.some((t) => !t.ok)) return reply.code(422).send({ error: "The process fails its own test cases.", tests });
    store.setProcess(cat, { live: def, draft: undefined, history: p.live ? [...p.history, p.live] : p.history });
    return def;
  });

  app.post<{ Body: { category?: string; version?: number } }>("/office/processes/restore", async (req, reply) => {
    const cat = req.body?.category ?? DEFAULT_CATEGORY;
    const p = store.process(cat);
    const old = p?.history.find((h) => h.version === req.body?.version);
    if (!p || !old) return notFound(reply);
    store.setProcess(cat, { ...p, draft: { ...old, version: nextVersion(cat), updatedAt: now().toISOString(), updatedBy: req.staff!.name } });
    return store.process(cat)!.draft;
  });

  const SAMPLES: Record<string, { person: string; defects: Defect[]; source: "web" | "portal" }> = {
    unclear: { person: "paul", defects: ["unclear_income"], source: "portal" },
    incomplete: { person: "mira", defects: ["parent_unsigned", "host_missing"], source: "portal" },
    complete: { person: "lea", defects: [], source: "web" },
    internship: { person: "jonas", defects: ["contract_unsigned"], source: "portal" },
  };

  /** Runs a process on a sample case in a scratch store. Nothing real is touched, and timers do not hold the process back. */
  const runSample = async (def: ProcessDef, sampleKey: string | undefined, decision: "approved" | "rejected" | "info" | "confirmed" | undefined) => {
    const sample = SAMPLES[sampleKey ?? "complete"] ?? SAMPLES.complete!;
    const scratch = new ScratchStore();
    const person = getPerson(sample.person, now());
    let a = newApplication(scratch, { student: person.student, stay: person.stay, language: "en", source: sample.source }, now());
    for (const d of sampleDocuments(person, sample.defects, "en")) a = addDocument(scratch, a, { filename: d.filename, mimeType: "application/pdf", content: d.content }, "student", now());
    a = { ...a, status: "submitted", submittedAt: now().toISOString() };
    const ctx = engineCtx(scratch, { instantWaits: true });
    a = await startRun(def, a, ctx);
    if (decision && a.flow?.waiting) {
      if (decision === "approved") a = { ...a, status: "approved", decision: { outcome: "approved", monthlyAmount: estimate(a, now()).monthly, note: "Test explanation", decidedAt: now().toISOString(), decidedBy: "Test" } };
      if (decision === "rejected") a = { ...a, status: "rejected", decision: { outcome: "rejected", monthlyAmount: 0, note: "Test explanation", decidedAt: now().toISOString(), decidedBy: "Test" } };
      if (decision === "info") a = { ...a, status: "info_requested", officeMessage: "Test question" };
      if (decision === "confirmed") a = { ...a, documents: a.documents.map((d) => ({ ...d, extraction: { ...d.extraction, needsReview: false } })) };
      a = await resumeRun(def, a, decision, ctx);
    }
    return { log: a.flow?.log ?? [], status: a.status, waiting: a.flow?.waiting ?? null, finished: a.flow?.finished ?? false, failed: a.flow?.failed ?? false, error: a.flow?.error ?? null, mails: a.outbox ?? [], integrations: a.integrations ?? [], team: a.assignedTeam ?? null, assignedTo: a.assignedTo?.name ?? null };
  };

  /** The sample cases of a process: did each one go through the steps and stop where it was supposed to? */
  const runProcessTests = async (def: ProcessDef) => {
    const results: { id: string; name: string; ok: boolean; failures: string[] }[] = [];
    for (const t of def.tests ?? []) {
      const r = await runSample(def, t.sample, t.decision as "approved" | "rejected" | "info" | "confirmed" | undefined);
      const visited = new Set(r.log.map((l) => l.nodeId));
      const failures: string[] = [];
      if (r.failed) failures.push(`The process stopped with an error: ${r.error?.message ?? "unknown"}`);
      for (const id of t.expect.visits) if (!visited.has(id)) failures.push(`Did not pass through “${def.nodes.find((n) => n.id === id)?.name ?? id}”`);
      if (t.expect.waitingAt !== undefined && (t.expect.waitingAt ?? null) !== r.waiting) failures.push(t.expect.waitingAt === null ? `Should not stop anywhere but stopped at “${def.nodes.find((n) => n.id === r.waiting)?.name ?? r.waiting}”` : `Should stop at “${def.nodes.find((n) => n.id === t.expect.waitingAt)?.name ?? t.expect.waitingAt}” but ${r.waiting ? `stopped at “${def.nodes.find((n) => n.id === r.waiting)?.name ?? r.waiting}”` : "did not stop"}`);
      results.push({ id: t.id, name: t.name, ok: failures.length === 0, failures });
    }
    return results;
  };

  app.post<{ Body: { def?: ProcessDef; sample?: string; decision?: "approved" | "rejected" | "info" | "confirmed" } }>("/office/processes/test", async (req, reply) => {
    const def = cleanDef(req.body?.def, req.staff!.name, 0);
    if (!def) return bad(reply, "Invalid process.");
    const issues = inputIssues(def);
    if (issues.length) return reply.code(422).send({ error: "The process has open issues.", issues });
    return runSample(def, req.body?.sample, req.body?.decision);
  });

  app.post<{ Body: { def?: ProcessDef } }>("/office/processes/tests", async (req, reply) => {
    const def = cleanDef(req.body?.def, req.staff!.name, 0);
    if (!def) return bad(reply, "Invalid process.");
    const issues = inputIssues(def);
    if (issues.length) return reply.code(422).send({ error: "The process has open issues.", issues });
    return { results: await runProcessTests(def) };
  });

  /** What changes against the live version, and what the process depends on: shown before publishing. */
  app.post<{ Body: { def?: ProcessDef } }>("/office/processes/impact", async (req, reply) => {
    const def = cleanDef(req.body?.def, req.staff!.name, 0);
    if (!def) return bad(reply, "Invalid process.");
    const live = store.process(def.catalogId)?.live ?? null;
    const deps = processDependencies(def);
    return {
      changes: diffProcess(live, def),
      liveVersion: live?.version ?? null,
      dependencies: {
        rules: deps.rules === null ? "all live rules" : `${deps.rules.length} rules`,
        messages: deps.messages.map((id) => store.liveMessage(id)?.name ?? id),
        documents: deps.documents.map((id) => allTemplates(store).find((t) => t.id === id)?.name.en ?? id),
        systems: deps.systems.map((id) => CONNECTORS.find((c) => c.id === id)?.name.en ?? id),
      },
    };
  });

  // ---- Timers: a waiting step lets the process carry on when its time is up ------------------
  const runTimers = async () => {
    const def = liveDef();
    if (!def) return 0;
    let fired = 0;
    for (const a of store.list()) {
      if (!timerDue(a, now())) continue;
      store.put(await resumeTimer(def, a, engineCtx()));
      fired += 1;
    }
    return fired;
  };
  app.post("/admin/timers/run", async () => ({ fired: await runTimers() }));
  /** Demo: moves the clock ahead so a timer can be shown without waiting for days. */
  app.post<{ Body: { days?: number } }>("/admin/clock", async (req, reply) => {
    const days = Number(req.body?.days ?? 0);
    if (!Number.isFinite(days) || days < 0 || days > 400) return bad(reply, "Please give a number of days between 0 and 400.");
    store.advanceClock(days);
    return { aheadDays: Math.round(store.clockOffsetMs() / 86_400_000), fired: await runTimers() };
  });

  /** A case whose process stopped with an error can be started again by a caseworker. */
  app.post<{ Params: { id: string } }>("/office/cases/:id/restart", async (req, reply) => {
    const a = store.get(req.params.id);
    if (!a) return notFound(reply);
    const me = req.staff!;
    if (!me.isAdmin && !me.isCaseworker) return bad(reply, "Only caseworkers and administrators can restart a process.", 403);
    if (!a.flow?.failed) return bad(reply, "This case's process has not stopped with an error.", 409);
    const def = liveDef();
    return v(def ? store.put(await retryRun(def, a, engineCtx())) : a);
  });

  // ---- Oversight: compare the same process across offices ------------------------------
  const ownOffice = (category: string): OfficeProcess | null => {
    const p = store.process(category)?.live;
    if (!p) return null;
    const list = store.list().filter((a) => a.status !== "draft");
    const insights = computeInsights(store.list(), now());
    const flows = list.filter((a) => a.flow);
    const rounds = list.length ? list.reduce((sum, a) => sum + a.history.filter((h) => h.kind === "info_requested").length, 0) / list.length : null;
    const states = store.ruleStates();
    const cfg = store.config();
    return {
      def: p,
      settings: { approvedRules: Object.entries(states).filter(([, st]) => st.status === "approved").map(([id]) => id), extractionDefault: cfg.defaultMethod, extractionByType: cfg.extraction, slaDays: cfg.slaDays, languages: cfg.languages },
      metrics: {
        medianDaysToDecision: insights.medianDaysToDecision,
        firstTimeComplete: insights.total ? insights.firstTimeComplete : null,
        reviewShare: flows.length ? Math.round((100 * flows.filter((a) => a.flow!.log.some((l) => l.kind === "review_fields")).length) / flows.length) : null,
        documentRounds: rounds === null ? null : Math.round(rounds * 10) / 10,
        casesPerMonth: Math.round((insights.perWeek.reduce((x, w) => x + w.count, 0) / 8) * 4.33),
      },
    };
  };

  app.get("/oversight/catalogue", async () => {
    const mine = Object.keys(store.processes());
    return {
      catalogue: PROCESS_CATALOG,
      coverage: catalogVariants().map((v) => ({
        id: v.id,
        offices: [...(mine.includes(v.id) && store.process(v.id)?.live ? [{ id: "musterstadt", name: store.config().name }] : []), ...PEER_OFFICES.filter((o) => o.processes[v.id]).map((o) => ({ id: o.id, name: o.name }))],
      })),
    };
  });

  app.get<{ Querystring: { category?: string } }>("/oversight/compare", async (req, reply) => {
    const category = req.query.category ?? DEFAULT_CATEGORY;
    if (!isCatalogVariant(category)) return notFound(reply);
    const reference = category === DEFAULT_CATEGORY ? { def: referenceProcess(), settings: REFERENCE_SETTINGS } : null;
    const offices = [
      ...(ownOffice(category) ? [{ id: "musterstadt", name: store.config().name, city: "Musterstadt", ...ownOffice(category)!, live: true }] : []),
      ...PEER_OFFICES.filter((o) => o.processes[category]).map((o) => ({ id: o.id, name: o.name, city: o.city, ...o.processes[category]!, live: false })),
    ];
    return {
      category,
      variant: catalogVariant(category),
      reference,
      offices: offices.map((o) => ({ ...o, harmony: reference ? harmony(o, reference) : null })),
    };
  });

  // ---- Demo reset (not linked from the UI) ----------------------------------
  // ---- Live demo: one prepared online application -------------------------------------------
  /**
   * Prepares Tim Hoffmann's application, filled in and with every document attached, ready to submit.
   * Earlier copies are removed, so the demo always starts from the same point.
   */
  app.post<{ Body: { lang?: string } }>("/demo/live-case", async (req, reply) => {
    const lang = req.body?.lang === "en" ? "en" : "de";
    // The demo's "Receive application" process is created here the first time, as if the office had just built it.
    if (!store.process(INTAKE_CATEGORY)) store.setProcess(INTAKE_CATEGORY, { live: { ...intakeProcess(), updatedAt: now().toISOString() }, history: [] });
    const person = getPerson("tim", now());
    for (const old of store.list().filter((x) => x.student.email === person.student.email)) store.removeApplication(old.id);
    let a = newApplication(store, { student: person.student, stay: person.stay, language: lang, source: "web" }, now());
    for (const d of sampleDocuments(person, ["parents_later"], lang)) {
      const read = await readFor(store, d.content, "application/pdf");
      a = addDocument(store, a, { filename: d.filename, mimeType: "application/pdf", content: d.content }, "student", now(), read);
    }
    a = store.put({ ...a, info: { parent_independent: "yes", years_worked: "5" }, updatedAt: now().toISOString() });
    return reply.code(201).send(v(a));
  });

  /** Recent finished or running runs of a process, newest first, with each step in order: for the replay in the builder. */
  app.get<{ Querystring: { category?: string } }>("/office/processes/runs", async (req) => {
    const category = req.query.category ?? DEFAULT_CATEGORY;
    const out: { id: string; caseId: string; reference: string; name: string; startedAt: string; status: string; version: number; failed: boolean; log: RunLogEntry[]; mails: Mail[] }[] = [];
    for (const a of store.list()) {
      const name = `${a.student.firstName} ${a.student.lastName}`;
      const mailsFrom = (from: string, to?: string) => (a.outbox ?? []).filter((m) => m.at >= from && (!to || m.at <= to));
      if (category === DEFAULT_CATEGORY && a.flow) {
        // Only the latest run of the standard process: the log restarts after "— new run —".
        const cut = a.flow.log.map((l) => l.note).lastIndexOf("— new run —");
        const log = a.flow.log.slice(cut + 1);
        if (!log.length) continue;
        out.push({ id: `${a.id}:flow`, caseId: a.id, reference: a.reference, name, startedAt: log[0]!.at, status: a.status, version: a.flow.version, failed: Boolean(a.flow.failed), log, mails: mailsFrom(log[0]!.at) });
      }
      for (const r of a.runs ?? []) if (r.catalogId === category) out.push({ id: r.id, caseId: a.id, reference: a.reference, name, startedAt: r.startedAt, status: r.status, version: r.version, failed: Boolean(r.failed), log: r.log, mails: mailsFrom(r.startedAt, r.finishedAt) });
    }
    return out.sort((x, y) => y.startedAt.localeCompare(x.startedAt)).slice(0, 12);
  });

  app.post("/admin/reset", async () => {
    store.clear();
    seedDemoData(store, now());
    watcher.reset();
    void watcher.run("event", { de: "Demo zurückgesetzt", en: "Demo reset" });
    return { ok: true, cases: store.list().length };
  });

  // ---- Context model and the always-on watcher -----------------------------------------------
  // Two triggers: every change in the office (right after the request) and a sweep on a schedule (server.ts)
  // for what nobody triggers, such as cases that stopped at a connector or approvals that wait too long.
  const watcher = new Watcher({ store, now, validate: inputIssues, runTests: runProcessTests, intervalMs: opts.watchIntervalMs ?? 5 * 60_000 });
  app.addHook("onResponse", async (req, reply) => {
    if (req.method === "GET" || reply.statusCode >= 400) return;
    const ev = eventFor(req.method, req.url);
    if (ev) void watcher.run("event", ev, req.staff?.name);
  });
  /** When docs/ontology/ changed on disk, the watcher sweeps right away against the new version. */
  const ontologyChanged = async () => {
    if (ontology().changed) await watcher.run("event", { de: "docs/ontology/ geändert", en: "docs/ontology/ changed" });
  };
  const contextState = async () => {
    await ontologyChanged();
    await watcher.settled();
    if (!watcher.hasRun) await watcher.run("startup", { de: "Erster Lauf", en: "First run" });
    return watcher.state();
  };
  app.get("/office/context", async () => contextState());
  app.post("/office/context/run", async (req) => {
    await watcher.run("manual", { de: "Von Hand gestartet", en: "Started by hand" }, req.staff?.name);
    return watcher.state();
  });
  /** Called by server.ts when docs/ontology/ changes. */
  app.post("/admin/ontology/check", async () => {
    await ontologyChanged();
    return { ok: true };
  });
  // ---- Ontology editor: pick an element, say what is wrong, accept, reject or refine the proposal ----------
  const itemCounts = () => {
    const m = new Map<string, number>();
    for (const n of buildGraph(store, { cases: true, now: now() }).nodes) m.set(n.type, (m.get(n.type) ?? 0) + 1);
    return m;
  };
  const ontologyView = () => {
    const doc = ontology();
    const counts = itemCounts();
    return {
      types: doc.ontology.types.map((t) => ({ ...t, count: counts.get(t.type) ?? 0 })),
      relations: doc.ontology.relations,
      contracts: doc.ontology.contracts ?? [],
      packs: doc.ontology.packs ?? [],
      files: doc.files,
      officeFile: OFFICE_FILE,
      error: doc.error,
      llm: llmAvailable(),
      proposals: [...store.ontologyProposals()].reverse().slice(0, 30),
    };
  };
  const ask = (entity: string | null, turns: ProposalTurn[]) => propose(ontology().ontology, entity, turns, itemCounts(), { fetchImpl: opts.agentFetch, available: llmAvailable(), now: now() });
  app.get("/office/ontology", async () => ontologyView());
  app.post<{ Body: { entity?: string | null; message?: string } }>("/office/ontology/proposals", async (req, reply) => {
    const message = String(req.body?.message ?? "").trim();
    if (!message) return bad(reply, "Say what is wrong or missing.", 422);
    const entity = req.body?.entity ? String(req.body.entity) : null;
    if (entity && !ontology().ontology.types.some((t) => t.type === entity)) return bad(reply, "This element is not in the ontology.", 404);
    const at = now().toISOString();
    const turns: ProposalTurn[] = [{ at, role: "admin", by: req.staff!.name, text: message }];
    const p: OntologyProposal = { id: randomUUID(), entity, status: "open", createdBy: req.staff!.name, createdAt: at, updatedAt: at, turns: [...turns, await ask(entity, turns)] };
    store.putOntologyProposal(p);
    return p;
  });
  const openProposal = (id: string, reply: FastifyReply) => {
    const p = store.ontologyProposals().find((x) => x.id === id);
    if (!p) return void bad(reply, "Proposal not found.", 404);
    if (p.status !== "open") return void bad(reply, "This proposal is already decided.", 409);
    return p;
  };
  app.post<{ Params: { id: string }; Body: { message?: string } }>("/office/ontology/proposals/:id/refine", async (req, reply) => {
    const p = openProposal(req.params.id, reply);
    if (!p) return reply;
    const message = String(req.body?.message ?? "").trim();
    if (!message) return bad(reply, "Say what should be different.", 422);
    const turns: ProposalTurn[] = [...p.turns, { at: now().toISOString(), role: "admin", by: req.staff!.name, text: message }];
    const next: OntologyProposal = { ...p, turns: [...turns, await ask(p.entity, turns)], updatedAt: now().toISOString() };
    store.putOntologyProposal(next);
    return next;
  });
  app.post<{ Params: { id: string } }>("/office/ontology/proposals/:id/reject", async (req, reply) => {
    const p = openProposal(req.params.id, reply);
    if (!p) return reply;
    const next: OntologyProposal = { ...p, status: "rejected", decidedBy: req.staff!.name, decidedAt: now().toISOString(), updatedAt: now().toISOString() };
    store.putOntologyProposal(next);
    return next;
  });
  app.post<{ Params: { id: string } }>("/office/ontology/proposals/:id/accept", async (req, reply) => {
    const p = openProposal(req.params.id, reply);
    if (!p) return reply;
    const last = p.turns.at(-1);
    if (last?.role !== "ai" || !last.changes?.length) return bad(reply, "There is no proposal to accept yet.", 409);
    // Applied again to the ontology as it is now: the files may have changed since the proposal was made.
    const result = preview(last.changes, ontology().ontology, itemCounts());
    if (result.problems.length) return bad(reply, `The proposal no longer fits the ontology: ${result.problems.join("; ")}`, 409);
    if (result.applied.length) {
      writeOffice(result.sections);
      reloadOntology();
    }
    const at = now().toISOString();
    const next: OntologyProposal = { ...p, status: "accepted", decidedBy: req.staff!.name, decidedAt: at, updatedAt: at, applied: { changes: result.applied, requests: result.requests.map(({ text: _t, ...r }) => r), file: OFFICE_FILE } };
    store.putOntologyProposal(next);
    if (result.applied.length) await watcher.run("event", { de: "Ontologie im Editor geändert", en: "Ontology changed in the editor" }, req.staff!.name);
    return next;
  });

  // ---- Agents: they work inside the process; the scheduler (server.ts) only starts and refreshes -------
  const agents = createAgentRunner({
    store,
    now,
    fetchImpl: opts.agentFetch,
    startProcess: async (a) => (liveDef() ? runLive(a) : null),
    waitsForDecision: (a) => {
      const def = liveDef();
      if (!def || !a.flow) return !a.flow;
      return def.nodes.find((n) => n.id === a.flow!.waiting)?.kind === "human_task";
    },
  });
  /** Called by the scheduler in server.ts, every couple of minutes. */
  app.post("/admin/agents/run", async () => agents.tick());
  /** What the agents hand to employees: cases to look at, cases ready for one click, cases waiting for the student. */
  app.get("/office/agents", async () => agentQueue(store));
  /** Called by the scheduler in server.ts. */
  app.post("/admin/watcher/run", async () => watcher.run("schedule", { de: "Planmäßiger Lauf", en: "Scheduled sweep" }));

  return app;
}
