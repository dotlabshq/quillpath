import Link from "next/link";
import { SITE, siteCopy } from "@/lib/site";
import { Logo } from "./logo";

export function SiteFooter() {
  const c = siteCopy().footer;
  return (
    <footer className="site-foot">
      <div className="site-wrap site-foot-row">
        <div className="site-foot-brand">
          <span className="site-brand">
            <Logo size={18} />
            quillpath
          </span>
          <p>{c.tagline}</p>
          <small>
            {c.openSource} · {c.by}
          </small>
        </div>
        <nav aria-label={c.product}>
          <b>{c.product}</b>
          <a href={SITE.app}>{c.links.app}</a>
          <Link href="/pricing">{c.links.pricing}</Link>
        </nav>
        <nav aria-label={c.resources}>
          <b>{c.resources}</b>
          <Link href="/docs/self-hosting">{c.links.selfHost}</Link>
          <Link href="/docs/claude">{c.links.claude}</Link>
          <a href={SITE.repo} rel="noopener noreferrer">
            {c.links.source}
          </a>
        </nav>
        <nav aria-label={c.legal}>
          <b>{c.legal}</b>
          <a href={SITE.terms}>{c.links.terms}</a>
          <a href={SITE.privacy}>{c.links.privacy}</a>
          <a href={SITE.refunds}>{c.links.refunds}</a>
        </nav>
      </div>
    </footer>
  );
}
