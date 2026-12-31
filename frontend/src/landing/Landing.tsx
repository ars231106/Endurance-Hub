import { Bib } from "../components/Bib";
import { Footer, Logo, ThemeSwitch } from "../components/chrome";
import { Icon } from "../components/Icon";
import { DAYS, FAQS, MEASURES, QUESTIONS, STEPS, WEEKS } from "./content";

const thisWeek = WEEKS.at(-1)!;
const heaviest = Math.max(...WEEKS.map((w) => w.load));

function SampleWeek() {
  return (
    <section className="wrap section" id="week">
      <div className="sec-head"><h2>This week</h2><span className="sub">Your dashboard, with a sample week</span></div>
      <div className="week">
        <div className="week-total">
          <div className="huge">{thisWeek.load.toLocaleString("en")}</div>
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
              <h1>Know when to back off.</h1>
              <p>Log your sessions. EnduranceHub compares this week with your last four and tells you if you are building fitness or heading for an injury.</p>
              <button className="btn" onClick={register}>Create your account</button>
            </div>
            <Bib value="1.18" left="Building safely" right="Ease off above 1.5" />
          </div>
        </section>

        <SampleWeek />

        <section className="wrap section" id="questions">
          <div className="sec-head"><h2>Three questions it answers</h2></div>
          {QUESTIONS.map(([question, answer, detail]) => (
            <div className="qa" key={question}><h3>{question}</h3><div><p>{answer}</p><p>{detail}</p></div></div>
          ))}
        </section>

        <section className="wrap section" id="measures">
          <div className="sec-head"><h2>What it measures</h2></div>
          <div className="measures">
            {MEASURES.map(({ label, items }) => (
              <div key={label}>
                <h3>{label}</h3>
                <dl>{items.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
              </div>
            ))}
          </div>
        </section>

        <section className="wrap section" id="how">
          <div className="sec-head"><h2>How it works</h2></div>
          <ol className="steps">
            {STEPS.map(([title, text]) => <li key={title}><h3>{title}</h3><p>{text}</p></li>)}
          </ol>
        </section>

        <section className="wrap section" id="faq">
          <div className="sec-head"><h2>FAQ</h2></div>
          <div className="faq">
            {FAQS.map(([question, answer]) => (
              <details key={question}><summary>{question}<Icon name="plus" /></summary><p>{answer}</p></details>
            ))}
          </div>
        </section>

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
