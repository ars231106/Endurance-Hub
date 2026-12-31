import { Bib } from "../components/Bib";
import { Footer, Logo, ThemeSwitch } from "../components/chrome";
import { CountUp } from "../components/CountUp";
import { Icon } from "../components/Icon";
import { InView, SectionHead } from "../components/InView";
import { useInView } from "../lib/motion";
import { DAYS, FAQS, MEASURES, QUESTIONS, STEPS, WEEKS } from "./content";

// One word per stride.
const HEADLINE = ["Know", "when", "to", "back", "off."];
const thisWeek = WEEKS.at(-1)!;
const heaviest = Math.max(...WEEKS.map((w) => w.load));

function SampleWeek() {
  const [ref, seen] = useInView();
  return (
    <section className="wrap section" id="week">
      <SectionHead title="This week">Your dashboard, with a sample week</SectionHead>
      <div className={`week view${seen ? " in" : ""}`} ref={ref}>
        <div className="week-total">
          <div className="huge"><CountUp value={thisWeek.load} run={seen} /></div>
          <b>load points</b>
          <span className="muted">5 sessions, 5 h 12 min, 63.4 km</span>
          <div className="week-bars">
            {WEEKS.map(({ from, load }) => (
              <div key={from}>{load.toLocaleString("en")}<i style={{ height: Math.round((load / heaviest) * 110) }} /><span>{from}</span></div>
            ))}
          </div>
        </div>
        <div className="week-days">
          {DAYS.map(({ day, what, km, load }) => (
            <div className="day" key={day}><span>{day}</span><span>{what}</span><span>{km}</span><strong>{load}</strong></div>
          ))}
          <p>The last column is load: minutes times how hard it felt, from 1 to 10.</p>
        </div>
      </div>
    </section>
  );
}

interface Props { hidden: boolean; onOpenAuth: (mode: "login" | "register") => void }

export function Landing({ hidden, onOpenAuth }: Props) {
  const login = () => onOpenAuth("login");
  const register = () => onOpenAuth("register");
  return (
    <div id="landing-view" className={hidden ? "hidden" : ""} hidden={hidden}>
      <header className="app-bar band">
        <div className="wrap bar-inner">
          <Logo />
          <nav className="bar-nav" aria-label="On this page">
            <a href="#questions">Why it helps</a><a href="#measures">What it measures</a><a href="#how">How it works</a><a href="#faq">FAQ</a>
          </nav>
          <div className="bar-right">
            <ThemeSwitch />
            <button className="text-btn" onClick={login}>Log in</button>
            <button className="btn" onClick={register}>Get started</button>
          </div>
        </div>
      </header>

      <main>
        <section className="band hero">
          <div className="wrap hero-inner">
            <div className="hero-copy">
              <h1>{HEADLINE.map((word, i) => <span key={word} style={{ animationDelay: `${i * 90}ms` }}>{word} </span>)}</h1>
              <p>Log your sessions. EnduranceHub compares this week with your last four and tells you if you are building fitness or heading for an injury.</p>
              <button className="btn" onClick={register}>Create your account</button>
            </div>
            <Bib value={1.18} left="Building safely" right="Ease off above 1.5" />
          </div>
        </section>

        <SampleWeek />

        <section className="wrap section" id="questions">
          <SectionHead title="Three questions it answers" />
          {QUESTIONS.map(([question, answer, detail]) => (
            <InView className="qa" key={question}><h3>{question}</h3><div><p>{answer}</p><p>{detail}</p></div></InView>
          ))}
        </section>

        <section className="wrap section" id="measures">
          <SectionHead title="What it measures" />
          <InView className="measures">
            {MEASURES.map(({ label, items }) => (
              <div key={label}>
                <h3>{label}</h3>
                <dl>{items.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
              </div>
            ))}
          </InView>
        </section>

        <section className="wrap section" id="how">
          <SectionHead title="How it works" />
          <InView><ol className="steps">
            {STEPS.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
          </ol></InView>
        </section>

        <section className="wrap section" id="faq">
          <SectionHead title="FAQ" />
          <div className="faq">
            {FAQS.map(([question, answer]) => (
              <details key={question}><summary>{question}<Icon name="plus" /></summary><p>{answer}</p></details>
            ))}
          </div>
        </section>

        <InView className="finish-line">{null}</InView>
        <section className="band finish">
          <div className="wrap">
            <div><h2>Pin your number on.</h2><p>Free, private, and yours to delete whenever you want.</p></div>
            <button className="btn" onClick={register}>Create your free account</button>
          </div>
        </section>
      </main>

      <Footer>
        <div className="foot-col">
          <h3>Product</h3>
          <a href="#questions">Why it helps</a><a href="#measures">What it measures</a><a href="#how">How it works</a><a href="#faq">FAQ</a>
        </div>
        <div className="foot-col">
          <h3>Account</h3>
          <button onClick={register}>Create account</button><button onClick={login}>Log in</button><button onClick={login}>Verify email</button>
        </div>
      </Footer>
    </div>
  );
}
