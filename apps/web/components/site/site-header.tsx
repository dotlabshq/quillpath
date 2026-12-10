import Link from "next/link";
import { ThemeToggle } from "@baseworks/ui";
import { SITE, siteCopy } from "@/lib/site";
import { Logo } from "./logo";

/** The website's top bar. On a phone the links fold into a <details> menu: no script. */
export function SiteHeader() {
  const c = siteCopy().nav;
  const links = [
    { href: "/#product", label: c.product },
    { href: "/#claude", label: c.claude },
    { href: "/docs", label: c.docs },
    { href: "/pricing", label: c.pricing },
  ];
  return (
    <header className="site-top">
      <a className="site-skip" href="#main">
        {c.skip}
      </a>
      <div className="site-wrap site-top-row">
        <Link href="/" className="site-brand" aria-label="quillpath">
          <Logo />
          quillpath
        </Link>
        <nav className="site-links" aria-label={c.product}>
          {links.map((l) => (
            <Link key={l.href} href={l.href}>
              {l.label}
            </Link>
          ))}
          <a href={SITE.repo} rel="noopener noreferrer">
            {c.github}
          </a>
        </nav>
        <div className="site-actions">
          <ThemeToggle prefix="qp" />
          <a className="site-signin" href={SITE.app}>
            {c.signIn}
          </a>
          <a className="btn sm" href={SITE.app}>
            {c.open}
          </a>
          <details className="site-menu">
            <summary aria-label={c.menu}>
              <span aria-hidden="true">☰</span>
            </summary>
            <div className="site-menu-panel">
              {links.map((l) => (
                <Link key={l.href} href={l.href}>
                  {l.label}
                </Link>
              ))}
              <a href={SITE.repo} rel="noopener noreferrer">
                {c.github}
              </a>
              <a href={SITE.app}>{c.signIn}</a>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}
