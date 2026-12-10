import { describe, expect, it } from "vitest";
import { en } from "./en";
import { plain, tokenize } from "./markup";

describe("site copy markup", () => {
  it("finds code, bold and links and leaves the rest as text", () => {
    expect(tokenize("Run `docker compose up`, then **open** [the app](/app).")).toEqual([
      { kind: "text", text: "Run " },
      { kind: "code", text: "docker compose up" },
      { kind: "text", text: ", then " },
      { kind: "bold", text: "open" },
      { kind: "text", text: " " },
      { kind: "link", text: "the app", href: "/app" },
      { kind: "text", text: "." },
    ]);
  });

  it("does not treat a lone backtick or bracket as markup", () => {
    expect(tokenize("a ` b [c] d").every((t) => t.kind === "text")).toBe(true);
  });

  it("strips the markup for plain text", () => {
    expect(plain("A **b** `c` [d](/e)")).toBe("A b c d");
  });

  it("links in the copy go to this site, the repository or localhost only", () => {
    const strings: string[] = [];
    const walk = (v: unknown): void => {
      if (typeof v === "string") strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === "object") Object.values(v).forEach(walk);
    };
    walk(en);
    const hrefs = strings.flatMap((s) =>
      tokenize(s).flatMap((t) => (t.kind === "link" ? [t.href] : [])),
    );
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toMatch(/^(\/|http:\/\/localhost)/);
  });
});
