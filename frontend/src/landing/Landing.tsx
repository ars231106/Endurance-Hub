import { type CSSProperties, type ReactNode, useEffect, useState } from "react";
import { Footer, Logo, ThemeSwitch } from "../components/chrome";
import { CountUp } from "../components/CountUp";
import { Icon } from "../components/Icon";
import {
  BOTTOM_PILLS, FAQS, FEATURE_CHIPS, METRIC_TABS, PERSONAS, STACK_CHIPS, STEPS, TOP_PILLS,
} from "./content";
import { Reveal } from "./Reveal";

const BAR_HEIGHTS = [45, 70, 55, 88, 62, 95, 40];
const LOAD_LEVELS = [1, 2, 0, 3, 1, 4, 0, 2, 1, 3, 0, 2, 4, 1, 1, 3, 2, 0, 4, 2, 1, 3, 2, 4, 1, 0, 3, 2];
const PACE_POINTS = "10,90 55,82 100,86 145,70 190,64 235,58 280,44 310,40";

const delay = (seconds: number): CSSProperties => ({ animationDelay: `${seconds}s` });
const visTitle: CSSProperties = { fontSize: 12, color: "var(--muted)", textTransform: "uppercase", letterSpacing: 1, marginBottom: 14 };
const visEnds: CSSProperties = { display: "flex", justifyContent: "space-between", fontSize: 12, color: "var(--muted)" };

/* Two badges rotate through real features. They're staggered so only one
   changes at a time, and each swaps while faded out, never mid-read. */
function CyclingPill({ className, items, startDelayMs }: { className: string; items: typeof TOP_PILLS; startDelayMs: number }) {
  const [index, setIndex] = useState(0);
  const [swapping, setSwapping] = useState(false);
  useEffect(() => {
    let interval = 0, swap = 0;
    const next = () => {
      setSwapping(true);
      swap = window.setTimeout(() => { setIndex((i) => i + 1); setSwapping(false); }, 350);
    };
    const start = window.setTimeout(() => { interval = window.setInterval(next, 4200); }, startDelayMs);
    return () => { clearTimeout(start); clearTimeout(swap); clearInterval(interval); };
  }, [startDelayMs]);
  const [icon, text] = items[index % items.length]!;
  return <div className={`float-pill ${className}${swapping ? " swapping" : ""}`}><Icon name={icon} /><span>{text}</span></div>;
}

function Marquee({ chips, reverse }: { chips: typeof FEATURE_CHIPS; reverse?: boolean }) {
  return (
    <div className={`marquee${reverse ? " rev" : ""}`}><div className="marquee-track">
      {/* Listed twice, which makes the -50% scroll loop seamlessly. */}
      {[0, 1].flatMap((copy) => chips.map(([icon, text, strong]) => (
        <div className="chip" key={`${copy}-${text}`} aria-hidden={copy === 1}><Icon name={icon} /> {text} <b>{strong}</b></div>
      )))}
    </div></div>
  );
}

function SectionHead({ kicker, title, children }: { kicker: string; title: string; children?: ReactNode }) {
  return (
    <Reveal className="section-head">
      <div className="kicker">{kicker}</div>
      <h2>{title}</h2>
      {children && <p>{children}</p>}
    </Reveal>
  );
}

function Feature({ title, text, points, children }: { title: string; text: string; points: string[]; children: ReactNode }) {
  return (
    <Reveal className="frow">
      <div>
        <h3>{title}</h3>
        <p>{text}</p>
        <ul className="flist">{points.map((p) => <li key={p}>{p}</li>)}</ul>
      </div>
      <div className="fvis">{children}</div>
    </Reveal>
  );
}

function RecordCard({ label, value, session, date }: { label: string; value: string; session: string; date: string }) {
  return (
    <div className="pr-item"><div className="pr-inner">
      <div className="pr-face"><span>{label}</span><span className="pv">{value}</span></div>
      <div className="pr-face pr-back"><span>{session}</span><span className="pv">{date}</span></div>
    </div></div>
  );
}

function Metrics() {
  const [active, setActive] = useState(METRIC_TABS[0]!);
  return (
    <section className="section" id="metrics">
      <SectionHead kicker="What gets measured" title="Pick a category, see what's computed">
        Sixteen endpoints of analytics and account tooling, grouped the way you'd actually think about your training.
      </SectionHead>
      <Reveal className="tabs-row">
        {METRIC_TABS.map((tab) => (
          <button key={tab.label} className={`mtab ${tab === active ? "active" : ""}`} onClick={() => setActive(tab)}>{tab.label}</button>
        ))}
      </Reveal>
      <Reveal className="metric-grid">
        {active.cards.map((card, i) => (
          <div className="mcard rise" style={delay(i * 0.09)} key={card.title}>
            <div className="mi"><Icon name={card.icon} /></div><h4>{card.title}</h4><p>{card.text}</p>
          </div>
        ))}
      </Reveal>
    </section>
  );
}

function Faq() {
  // The answer's real height, measured on click: CSS can't animate to "auto".
  const [open, setOpen] = useState<{ index: number; height: number } | null>(null);
  return (
    <Reveal className="faq">
      {FAQS.map(([question, answer], i) => {
        const isOpen = open?.index === i;
        return (
          <div className={`faq-item${isOpen ? " open" : ""}`} key={question}>
            <button className="faq-q" aria-expanded={isOpen} onClick={(e) => setOpen(isOpen ? null
              : { index: i, height: e.currentTarget.nextElementSibling?.scrollHeight ?? 0 })}>
              {question}<Icon name="plus" className="ico" />
            </button>
            <div className="faq-a" style={isOpen ? { maxHeight: open.height } : undefined}><p>{answer}</p></div>
          </div>
        );
      })}
    </Reveal>
  );
}

interface Props { hidden: boolean; onOpenAuth: (mode: "login" | "register") => void }

export function Landing({ hidden, onOpenAuth }: Props) {
  const login = () => onOpenAuth("login");
  const register = () => onOpenAuth("register");
  return (
    <div id="landing-view" className={hidden ? "hidden" : ""} hidden={hidden}>
      <nav>
        <Logo />
        <div className="nav-links">
          <a href="#features">Features</a>
          <a href="#metrics">Metrics</a>
          <a href="#how">How it works</a>
          <a href="#who">Who it's for</a>
          <a href="#faq">FAQ</a>
        </div>
        <div className="nav-actions">
          <ThemeSwitch />
          <button className="btn-ghost" onClick={login}>Log in</button>
          <button className="btn" onClick={register}>Get started</button>
        </div>
      </nav>

      <section className="hero">
        <div className="hero-copy">
          <div className="eyebrow rise" style={delay(0.05)}>Free forever · No ads · Your data stays yours</div>
          <h1 className="rise" style={delay(0.15)}>Training analytics that <span className="grad-text">explain your training</span></h1>
          <p className="lead rise" style={delay(0.3)}>Most apps tell you how far you went. EnduranceHub tells you what it cost you — weekly training load, pace trends, records and streaks, computed from every session you log.</p>
          <div className="hero-cta rise" style={delay(0.42)}>
            <button className="btn" onClick={register}>Create your account</button>
            <button className="btn-ghost" onClick={() => document.getElementById("features")?.scrollIntoView()}>See how it works</button>
          </div>
          <div className="hero-note rise" style={delay(0.54)}>Takes about 30 seconds. Email verification, then straight to your dashboard.</div>
        </div>
        <div className="hero-visual">
          <CyclingPill className="fp1" items={TOP_PILLS} startDelayMs={0} />
          <CyclingPill className="fp2" items={BOTTOM_PILLS} startDelayMs={2100} />
          <div className="mock">
            <div className="mock-head"><span>This week</span><span>Mon – Sun</span></div>
            <div className="mock-row">
              <div className="mock-stat"><div className="v" style={{ color: "var(--accent)" }}>42.6</div><div className="l">km</div></div>
              <div className="mock-stat"><div className="v" style={{ color: "var(--accent2)" }}>5:12</div><div className="l">avg pace</div></div>
              <div className="mock-stat"><div className="v">1,240</div><div className="l">load</div></div>
            </div>
            <div className="mock-bars">
              {BAR_HEIGHTS.map((h, i) => <div key={i} style={{ height: `${h}%`, ...delay(i * 0.08) }} />)}
            </div>
          </div>
        </div>
      </section>

      <div className="trust">
        <div className="trust-inner">
          {([[16, "API endpoints"], [4, "Analytics engines"], [3, "Sport types"], [100, "% your data"]] as const).map(([n, label]) => (
            <div className="tstat" key={label}><CountUp className="num" value={n} durationMs={1500} /><div className="lbl">{label}</div></div>
          ))}
        </div>
      </div>

      <Marquee chips={FEATURE_CHIPS} />
      <Marquee chips={STACK_CHIPS} reverse />

      <section className="section" id="features">
        <SectionHead kicker="Why EnduranceHub" title="Three questions every athlete should be able to answer">
          Distance alone doesn't tell you whether you're building fitness or digging a hole. These do.
        </SectionHead>

        <Feature title="How hard was this week, really?"
          text="Every session's duration is multiplied by how hard it felt (RPE 1–10) and summed across the week — the session-RPE method sports scientists use to quantify training stress. Two easy hours and one brutal interval session can carry the same load, and only one of them shows up in your mileage."
          points={["Monday-anchored weeks that match your calendar", "Distance bars and load line on a single chart", "Instantly spot build weeks vs. recovery weeks"]}>
          <div style={visTitle}>Load intensity · last 4 weeks</div>
          <div className="load-grid">
            {/* Staggered so the cells ripple diagonally, not all at once. */}
            {LOAD_LEVELS.map((level, i) => <div key={i} className={`lv${level}`} style={delay(((i % 7) + Math.floor(i / 7)) * 0.13)} />)}
          </div>
          <div style={{ ...visEnds, marginTop: 12 }}><span>Lighter</span><span>Heavier</span></div>
        </Feature>

        <Feature title="Am I actually getting faster?"
          text="Pace is tracked per session and averaged across your whole history, so improvement shows up as a trend instead of a feeling. Personal records update the moment a workout beats them — longest distance, longest duration and best pace, each with the date it happened."
          points={["Records recalculated on every save", "Best pace ignores sub-1km efforts, so sprints can't fake a record", "Average pace across all activities, not just runs"]}>
          <div style={{ ...visTitle, marginBottom: 16 }}>Personal records</div>
          <div className="pr-list">
            <RecordCard label="Longest distance" value="21.1 km" session="Sunday Run" date="12 Jun" />
            <RecordCard label="Longest duration" value="118 min" session="Saturday Hike" date="3 May" />
            <RecordCard label="Best pace" value="4:38 /km" session="Tuesday Run" date="28 Jun" />
          </div>
        </Feature>

        <Feature title="Am I showing up consistently?"
          text="Consistency beats intensity over a season. EnduranceHub counts consecutive training days and remembers your all-time best, and it won't break today's streak just because you haven't logged this evening's session yet."
          points={["Current and longest streak, side by side", "Grace until end of day — no false breaks", "Every sport counts, not just running"]}>
          <div style={visTitle}>Pace trend · min per km</div>
          <svg viewBox="0 0 320 120" className="pace-line" style={{ width: "100%" }}>
            <polyline className="pace-ghost" points={PACE_POINTS} />
            <polyline className="pace-path" points={PACE_POINTS} pathLength="1" />
            <circle className="pace-dot" cx="310" cy="40" r="5" />
          </svg>
          <div style={visEnds}><span>8 weeks ago</span><span>Today</span></div>
        </Feature>
      </section>

      <Metrics />

      <section className="section" id="how">
        <SectionHead kicker="How it works" title="From empty dashboard to real insight in four steps">
          No devices to pair, no subscription, no onboarding survey. Log a session and the analytics appear.
        </SectionHead>
        <div className="steps">
          {STEPS.map(([title, text]) => <Reveal className="step" key={title}><h4>{title}</h4><p>{text}</p></Reveal>)}
        </div>
      </section>

      <section className="section" id="who">
        <SectionHead kicker="Who it's for" title="Built for anyone who trains on purpose">
          One log, three sports, and metrics that mean the same thing whichever one you're doing.
        </SectionHead>
        <div className="persona-grid">
          {PERSONAS.map(([tag, title, text]) => (
            <Reveal className="persona" key={tag}><div className="ptag">{tag}</div><h4>{title}</h4><p>{text}</p></Reveal>
          ))}
        </div>
      </section>

      <section className="section" id="faq">
        <SectionHead kicker="FAQ" title="Questions, answered" />
        <Faq />
      </section>

      <Reveal className="cta-band">
        <h2>Your next personal best starts with one logged session.</h2>
        <p>Free, private, and yours to delete whenever you want.</p>
        <button className="btn" onClick={register}>Create your free account</button>
      </Reveal>

      <Footer>
        <div className="foot-col">
          <h5>Product</h5>
          <a href="#features">Features</a><a href="#metrics">Metrics</a><a href="#how">How it works</a><a href="#faq">FAQ</a>
        </div>
        <div className="foot-col">
          <h5>Account</h5>
          <span onClick={register}>Create account</span><span onClick={login}>Log in</span><span onClick={login}>Verify email</span>
        </div>
      </Footer>
    </div>
  );
}
