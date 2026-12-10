import type { Metadata } from "next";
import Link from "next/link";
import { siteCopy } from "@/lib/site";

const p = siteCopy().pricing;
export const metadata: Metadata = { title: p.title };

export default function PricingPage() {
  return (
    <section className="site-section">
      <div className="site-wrap">
        <h1 className="site-h1">{p.title}</h1>
        <p className="site-sub">{p.lead}</p>
        <p className="site-sub">{p.tax}</p>
        <p className="site-placeholder" role="note">
          <span className="site-badge warn">{p.note}</span> {p.noteText}
        </p>
        <div className="site-plans">
          {p.plans.map((plan) => (
            <div key={plan.name} className={"site-plan" + ("featured" in plan ? " featured" : "")}>
              <h2>{plan.name}</h2>
              <p className="site-price">
                <b>{plan.price}</b> <span>{plan.per}</span>
              </p>
              {"annual" in plan && plan.annual ? (
                <p className="site-plan-annual">
                  {plan.annual} {plan.per}, {p.annualLabel}
                </p>
              ) : null}
              <p className="site-plan-blurb">{plan.blurb}</p>
              <ul className="site-ticks">
                {plan.features.map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
              <a className={"btn" + ("featured" in plan ? "" : " ghost")} href={plan.href}>
                {plan.cta}
              </a>
            </div>
          ))}
        </div>
        <div className="site-card site-self">
          <div>
            <h2>{p.self.title}</h2>
            <p>{p.self.text}</p>
          </div>
          <Link className="btn ghost" href="/docs/self-hosting">
            {p.self.cta}
          </Link>
        </div>
        <div className="site-faq">
          {p.faq.map((f) => (
            <details key={f.q}>
              <summary>{f.q}</summary>
              <p>{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
