"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useI18n } from "@/lib/i18n";
import type { DemoScene, Hud } from "./scene";
import { BLOCKS, S, SHAPE_NAME, STEPS, type Bi } from "./script";
import "./demo.css";

const pad = (n: number) => String(Math.floor(n)).padStart(2, "0");
const hms = (s: number) => `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)}`;

const UI = {
  calendar: { de: "Kalendertage", en: "Calendar days" },
  day: { de: "Tag", en: "Day" },
  processing: { de: "Bearbeitungszeit im Amt", en: "Processing time in the office" },
  waiting: { de: "wartet auf Unterlagen", en: "waiting for documents" },
  blocks: { de: "Bausteine", en: "Blocks" },
  agent: { de: "Agent", en: "Agent" },
  person: { de: "Mensch", en: "Person" },
  reads: { de: "Liest / schreibt", en: "Reads / writes" },
  channels: { de: "Eingänge", en: "Channels" },
  rules: { de: "Regeln", en: "Rules" },
  next: { de: "Weiter", en: "Next" },
  back: { de: "Zurück", en: "Back" },
  hint: { de: "→ / Leertaste weiter · ← zurück · R wiederholen · P Pause · L Sprache · F Vollbild", en: "→ / space next · ← back · R replay · P pause · L language · F fullscreen" },
  exit: { de: "Demo verlassen", en: "Exit demo" },
  before: { de: "Heute, auf Papier", en: "Today, on paper" },
  after: { de: "Mit dem Prozess", en: "With the process" },
  fig: {
    days: { de: "bis zum Bescheid", en: "to a decision" },
    handovers: { de: "Übergaben", en: "hand-overs" },
    work: { de: "Bearbeitung", en: "processing" },
  },
  illustrative: { de: "Zeiten zur Veranschaulichung", en: "Timings for illustration" },
};

export function ProcessDemo() {
  const { lang, setLang } = useI18n();
  const L = (b: Bi) => b[lang];
  const host = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<DemoScene | null>(null);
  const [step, setStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stepRef = useRef(0);
  const startRef = useRef(0);
  const timeRef = useRef(0);
  const pausedRef = useRef<number | null>(null);
  const forwardRef = useRef(false); // auto steps only move on when they were reached going forward
  const timerRef = useRef<HTMLDivElement>(null);
  const subRef = useRef<HTMLDivElement>(null);
  const [hud, setHud] = useState<Pick<Hud, "mode" | "focus" | "built" | "waiting">>({ mode: "none", focus: null, built: 0, waiting: false });
  const [done, setDone] = useState(false);
  const langRef = useRef(lang);
  langRef.current = lang;

  const go = useCallback((s: number, forward = false) => {
    const n = Math.max(0, Math.min(STEPS.length - 1, s));
    forwardRef.current = forward;
    stepRef.current = n;
    pausedRef.current = null;
    startRef.current = performance.now();
    setStep(n);
    setDone(false);
  }, []);

  const next = useCallback(() => {
    const dur = STEPS[stepRef.current].dur;
    pausedRef.current = null;
    if (timeRef.current < dur - 0.05) startRef.current = performance.now() - dur * 1000; // finish this beat first
    else if (stepRef.current < STEPS.length - 1) go(stepRef.current + 1, true);
  }, [go]);

  // the scene and the render loop
  useEffect(() => {
    let raf = 0;
    let alive = true;
    const t0 = performance.now();
    startRef.current = t0;
    import("./scene")
      .then(({ createDemoScene }) => {
        if (!alive || !host.current) return;
        const sc = createDemoScene(host.current, langRef.current);
        sceneRef.current = sc;
        let last = { mode: "", focus: -2, built: -1, waiting: false, done: false };
        const loop = (now: number) => {
          const s = stepRef.current;
          const dur = STEPS[s].dur;
          const t = pausedRef.current ?? Math.min((now - startRef.current) / 1000, dur);
          timeRef.current = t;
          const h = sc.update(s, t, (now - t0) / 1000);
          const isDone = t >= dur;
          if (isDone && STEPS[s].auto && forwardRef.current && pausedRef.current === null) go(s + 1, true);
          // timer text is written directly to avoid re-rendering every frame
          const lg = langRef.current;
          if (timerRef.current && subRef.current) {
            if (h.mode === "days") {
              timerRef.current.textContent = `${UI.day[lg]} ${Math.floor(h.days)}`;
              subRef.current.textContent = UI.calendar[lg];
            } else if (h.mode === "clock") {
              timerRef.current.textContent = hms(h.seconds);
              subRef.current.textContent = `${UI.processing[lg]} · ${UI.day[lg]} ${Math.floor(h.days)}${h.waiting ? ` · ${UI.waiting[lg]}` : ""}`;
            } else if (h.mode === "build") {
              timerRef.current.textContent = `${h.built} / ${BLOCKS.length}`;
              subRef.current.textContent = UI.blocks[lg];
            }
          }
          if (h.mode !== last.mode || h.focus !== last.focus || h.built !== last.built || h.waiting !== last.waiting || isDone !== last.done) {
            last = { mode: h.mode, focus: h.focus ?? -1, built: h.built, waiting: h.waiting, done: isDone };
            setHud({ mode: h.mode, focus: h.focus, built: h.built, waiting: h.waiting });
            setDone(isDone);
          }
          raf = requestAnimationFrame(loop);
        };
        raf = requestAnimationFrame(loop);
      })
      .catch((e: unknown) => setError(String(e)));
    return () => {
      alive = false;
      cancelAnimationFrame(raf);
      sceneRef.current?.dispose();
      sceneRef.current = null;
    };
  }, []);

  useEffect(() => sceneRef.current?.setLang(lang), [lang]);

  // for rehearsing and testing: window.__demoSeek(step, seconds) freezes that moment
  useEffect(() => {
    (window as unknown as { __demoSeek?: (s: number, t: number) => void }).__demoSeek = (s, t) => {
      go(s);
      pausedRef.current = t;
    };
  }, [go]);

  // keyboard and presenter clickers
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key;
      if (k === "ArrowRight" || k === " " || k === "PageDown" || k === "Enter") next();
      else if (k === "ArrowLeft" || k === "PageUp") go(stepRef.current - 1);
      else if (k === "r" || k === "R") go(stepRef.current);
      else if (k === "Home") go(0);
      else if (k === "p" || k === "P") {
        if (pausedRef.current === null) pausedRef.current = timeRef.current;
        else (startRef.current = performance.now() - pausedRef.current * 1000), (pausedRef.current = null);
      }
      else if (k === "l" || k === "L") setLang(langRef.current === "de" ? "en" : "de");
      else if (k === "f" || k === "F") {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.();
      } else if (/^[1-9]$/.test(k) && Number(k) <= STEPS.length) go(Number(k) - 1, true);
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, next, setLang]);

  const def = STEPS[step];
  const focus = hud.focus !== null ? BLOCKS[hud.focus] : null;

  return (
    <div className="demo" data-step={step}>
      <div className="demo-stage" ref={host} onClick={next} />
      <div className="demo-vignette" aria-hidden />

      <header className="demo-top">
        <div className="demo-title" key={`t${step}-${lang}`}>
          <div className="demo-kicker">{L(def.kicker)}</div>
          <h1>{L(def.title)}</h1>
        </div>
        <div className={`demo-timer ${hud.mode === "none" ? "is-hidden" : ""} ${hud.mode === "days" ? "is-days" : ""} ${hud.waiting ? "is-waiting" : ""}`}>
          <div className="demo-timer-value" ref={timerRef} />
          <div className="demo-timer-sub" ref={subRef} />
        </div>
      </header>

      {focus && step !== S.FINAL && (
        <aside className="demo-focus" key={`f${hud.focus}`}>
          <div className="demo-focus-kind">{L(SHAPE_NAME[focus.shape])}</div>
          <div className="demo-focus-name">{L(focus.name)}</div>
          {focus.agent && (
            <div className="demo-focus-row">
              <span className={`demo-dot ${focus.agent.human ? "is-human" : "is-agent"}`} />
              <div>
                <div className="demo-focus-label">{focus.agent.human ? UI.person[lang] : UI.agent[lang]}</div>
                <div>{L(focus.agent.name)}</div>
                {focus.agent.note && <div className="demo-focus-note">{L(focus.agent.note)}</div>}
              </div>
            </div>
          )}
          {focus.docs.length > 0 && (
            <div className="demo-focus-row">
              <span className="demo-dot is-doc" />
              <div>
                <div className="demo-focus-label">{focus.id === "intake" ? UI.channels[lang] : UI.reads[lang]}</div>
                {focus.docs.map((d, i) => <div key={i}>{L(d.name)}</div>)}
              </div>
            </div>
          )}
          {focus.rules.length > 0 && (
            <div className="demo-focus-row">
              <span className="demo-dot is-rule" />
              <div>
                <div className="demo-focus-label">{UI.rules[lang]}</div>
                {focus.rules.map((r, i) => <div key={i}>{L(r)}</div>)}
              </div>
            </div>
          )}
        </aside>
      )}

      {step === S.FINAL && (
        <section className="demo-compare">
          <div className="demo-col is-before">
            <div className="demo-col-head">{UI.before[lang]}</div>
            <Fig n="49" unit={lang === "de" ? "Tage" : "days"} label={UI.fig.days[lang]} />
            <Fig n="11" label={UI.fig.handovers[lang]} />
            <Fig n="~3½" unit={lang === "de" ? "Std." : "hrs"} label={UI.fig.work[lang]} />
          </div>
          <div className="demo-arrow">→</div>
          <div className="demo-col is-after">
            <div className="demo-col-head">{UI.after[lang]}</div>
            <Fig n="1" unit={lang === "de" ? "Tag" : "day"} label={UI.fig.days[lang]} />
            <Fig n="2" label={UI.fig.handovers[lang]} />
            <Fig n="12" unit="min" label={UI.fig.work[lang]} />
          </div>
          <div className="demo-footnote">{UI.illustrative[lang]}</div>
        </section>
      )}

      <footer className="demo-bottom">
        <p className="demo-caption" key={`c${step}-${lang}`}>{L(def.caption)}</p>
        <div className="demo-controls">
          <Link href="/" className="demo-btn demo-exit">{UI.exit[lang]}</Link>
          <button className="demo-btn" onClick={() => go(step - 1)} disabled={step === 0} aria-label={UI.back[lang]}>←</button>
          <div className="demo-dots">
            {STEPS.map((s, i) => (
              <button key={i} className={`demo-step-dot ${i === step ? "is-on" : ""} ${i < step ? "is-past" : ""}`} onClick={() => go(i, i > step)} title={L(s.title)} aria-label={L(s.title)} />
            ))}
          </div>
          <button className={`demo-btn demo-next ${done && step < STEPS.length - 1 ? "is-ready" : ""}`} onClick={next} disabled={done && step === STEPS.length - 1}>
            {UI.next[lang]} →
          </button>
          <button className="demo-btn demo-lang" onClick={() => setLang(lang === "de" ? "en" : "de")}>
            <span className={lang === "de" ? "is-on" : ""}>DE</span> · <span className={lang === "en" ? "is-on" : ""}>EN</span>
          </button>
        </div>
        <div className="demo-hint">{UI.hint[lang]}</div>
      </footer>

      {error && <div className="demo-error">{error}</div>}
    </div>
  );
}

function Fig({ n, unit, label }: { n: string; unit?: string; label: string }) {
  return (
    <div className="demo-fig">
      <span className="demo-fig-n">{n}</span>
      {unit && <span className="demo-fig-u">{unit}</span>}
      <span className="demo-fig-l">{label}</span>
    </div>
  );
}
