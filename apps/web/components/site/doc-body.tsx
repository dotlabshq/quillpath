import type { Block, DocPage } from "@/lib/site";
import { rich } from "@/lib/site/rich";
import { CodeBlock } from "./code-block";

function BlockView({ b }: { b: Block }) {
  switch (b.kind) {
    case "p":
      return <p>{rich(b.text)}</p>;
    case "note":
      return <p className="site-note">{rich(b.text)}</p>;
    case "code":
      return <CodeBlock text={b.text} label={b.label} />;
    case "list":
      return (
        <ul>
          {b.items.map((it, i) => (
            <li key={i}>{rich(it)}</li>
          ))}
        </ul>
      );
    case "steps":
      return (
        <ol className="site-steps">
          {b.items.map((it, i) => (
            <li key={i}>{rich(it)}</li>
          ))}
        </ol>
      );
    case "table":
      return (
        <div className="site-table">
          <table>
            <thead>
              <tr>
                {b.head.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((cell, j) => (
                    <td key={j}>{rich(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}

/** A docs page: title, lead, a contents list and the sections. */
export function DocBody({ page, onThisPage }: { page: DocPage; onThisPage: string }) {
  return (
    <div className="site-doc">
      <aside className="site-toc" aria-label={onThisPage}>
        <b>{onThisPage}</b>
        {page.sections.map((s) => (
          <a key={s.id} href={`#${s.id}`}>
            {s.title}
          </a>
        ))}
      </aside>
      <article className="site-prose">
        <h1>{page.title}</h1>
        <p className="site-lead">{rich(page.lead)}</p>
        {page.sections.map((s) => (
          <section key={s.id} id={s.id}>
            <h2>
              <a href={`#${s.id}`}>{s.title}</a>
            </h2>
            {s.blocks.map((b, i) => (
              <BlockView key={i} b={b} />
            ))}
          </section>
        ))}
      </article>
    </div>
  );
}
