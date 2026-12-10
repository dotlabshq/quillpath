import type { Metadata } from "next";
import Link from "next/link";
import { siteCopy } from "@/lib/site";

const d = siteCopy().docs;
export const metadata: Metadata = { title: d.title };

export default function DocsPage() {
  return (
    <section className="site-section">
      <div className="site-wrap site-narrow">
        <h1 className="site-h1">{d.title}</h1>
        <p className="site-sub">{d.lead}</p>
        <div className="site-doc-cards">
          {d.pages.map((pg) => (
            <Link key={pg.href} href={pg.href} className="site-card site-doc-card">
              <h2>{pg.title}</h2>
              <p>{pg.text}</p>
              <span className="site-more">→</span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}
