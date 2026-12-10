// The website copy's inline markup, parsed: `code`, **bold** and [label](href). Nothing
// else, and no HTML. rich.tsx renders the tokens.

export type Token =
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "bold"; text: string }
  | { kind: "link"; text: string; href: string };

const TOKEN = /(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\([^)\s]+\))/g;
const LINK = /^\[([^\]]+)\]\(([^)\s]+)\)$/;

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  for (const part of text.split(TOKEN)) {
    if (!part) continue;
    const link = LINK.exec(part);
    if (part.length > 2 && part.startsWith("`") && part.endsWith("`"))
      out.push({ kind: "code", text: part.slice(1, -1) });
    else if (part.length > 4 && part.startsWith("**") && part.endsWith("**"))
      out.push({ kind: "bold", text: part.slice(2, -2) });
    else if (link) out.push({ kind: "link", text: link[1] ?? "", href: link[2] ?? "" });
    else out.push({ kind: "text", text: part });
  }
  return out;
}

/** Plain text of the same string, for meta tags and labels. */
export function plain(text: string): string {
  return tokenize(text)
    .map((t) => t.text)
    .join("");
}
