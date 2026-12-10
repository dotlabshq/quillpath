import Link from "next/link";
import { CodeBlock } from "@/components/site/code-block";
import { DeskIllustration } from "@/components/site/desk-illustration";
import { SITE, siteCopy } from "@/lib/site";
import { rich } from "@/lib/site/rich";

export default function HomePage() {
  const h = siteCopy().home;
  return (
    <>
      <section className="site-hero">
        <div className="site-wrap site-hero-grid">
          <div className="site-hero-text">
            <p className="site-eyebrow">{h.eyebrow}</p>
            <h1>{h.title}</h1>
            <p className="site-lead">{rich(h.lead)}</p>
            <div className="site-ctas">
              <a className="btn" href={SITE.app}>
                {h.ctaPrimary}
              </a>
              <Link className="btn ghost" href="/docs/self-hosting">
                {h.ctaSecondary}
              </Link>
            </div>
            <p className="site-hero-note">{h.heroNote}</p>
          </div>
          <DeskIllustration />
        </div>
      </section>

      <section className="site-band site-problem">
        <div className="site-wrap site-narrow">
          <h2>{h.problem.title}</h2>
          <p>{h.problem.body}</p>
        </div>
      </section>

      <section className="site-section" id="product">
        <div className="site-wrap">
          <h2 className="site-h2">{h.ball.title}</h2>
          <div className="site-duo">
            {h.ball.items.map((it) => (
              <div key={it.term} className="site-card">
                <h3>{it.term}</h3>
                <p>{rich(it.text)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section">
        <div className="site-wrap">
          <h2 className="site-h2">{h.principles.title}</h2>
          <p className="site-sub">{h.principles.lead}</p>
          <div className="site-grid4">
            {h.principles.items.map((it, i) => (
              <div key={it.title} className="site-principle">
                <span className="site-num">{String(i + 1).padStart(2, "0")}</span>
                <h3>{it.title}</h3>
                <p>{rich(it.text)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section site-alt">
        <div className="site-wrap">
          <h2 className="site-h2">{h.features.title}</h2>
          <div className="site-grid4">
            {h.features.items.map((it) => (
              <div key={it.title} className="site-feature">
                <h3>{it.title}</h3>
                <p>{rich(it.text)}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="site-section" id="claude">
        <div className="site-wrap site-split">
          <div>
            <p className="site-eyebrow">{h.claude.eyebrow}</p>
            <h2 className="site-h2">{h.claude.title}</h2>
            <p className="site-sub">{rich(h.claude.lead)}</p>
            <ol className="site-steps">
              {h.claude.steps.map((s, i) => (
                <li key={i}>{rich(s)}</li>
              ))}
            </ol>
            <Link className="site-more" href="/docs/claude">
              {h.claude.more} →
            </Link>
          </div>
          <div className="site-split-side">
            <CodeBlock label={h.claude.codeLabel} text={h.claude.code} />
            <div className="site-card site-mail">
              <h3>
                {h.mail.title} <span className="site-badge">{h.mail.badge}</span>
              </h3>
              <p>{rich(h.mail.text)}</p>
            </div>
            <div className="site-card">
              <h3>{h.api.title}</h3>
              <ul className="site-ticks">
                {h.api.items.map((it) => (
                  <li key={it}>{rich(it)}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>

      <section className="site-section site-alt" id="open-source">
        <div className="site-wrap">
          <p className="site-eyebrow">{h.open.eyebrow}</p>
          <h2 className="site-h2">{h.open.title}</h2>
          <p className="site-sub">{h.open.lead}</p>
          <div className="site-duo">
            <div className="site-card">
              <h3>{h.open.selfTitle}</h3>
              <ul className="site-ticks">
                {h.open.selfItems.map((it) => (
                  <li key={it}>{rich(it)}</li>
                ))}
              </ul>
              <Link className="site-more" href="/docs/self-hosting">
                {h.open.selfCta} →
              </Link>
            </div>
            <div className="site-card">
              <h3>{h.open.hostedTitle}</h3>
              <ul className="site-ticks">
                {h.open.hostedItems.map((it) => (
                  <li key={it}>{rich(it)}</li>
                ))}
              </ul>
              <Link className="site-more" href="/pricing">
                {h.open.hostedCta} →
              </Link>
            </div>
          </div>
        </div>
      </section>

      <section className="site-section">
        <div className="site-wrap site-narrow">
          <h2 className="site-h2">{h.notList.title}</h2>
          <p className="site-sub">{h.notList.lead}</p>
          <ul className="site-nots">
            {h.notList.items.map((it) => (
              <li key={it}>{it}</li>
            ))}
          </ul>
        </div>
      </section>

      <section className="site-final">
        <div className="site-wrap site-narrow">
          <h2>{h.final.title}</h2>
          <p>{h.final.text}</p>
          <div className="site-ctas">
            <a className="btn" href={SITE.app}>
              {h.final.cta}
            </a>
            <Link className="btn ghost" href="/docs">
              {h.final.secondary}
            </Link>
          </div>
        </div>
      </section>
    </>
  );
}
