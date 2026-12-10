// quillpath's public API, as the CLI uses it: the site's /v1 (quillpath), /v1/auth (sign-in),
// /v1/org (organizations) and /v1/iam (organization keys). One function per call it needs.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface Caller {
  url: string;
  token: string;
  orgId?: string;
  fetch?: typeof fetch;
}

async function call<T>(
  c: Caller,
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<T> {
  const f = c.fetch ?? fetch;
  let res: Response;
  try {
    res = await f(`${c.url}${path}`, {
      method,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${c.token}`,
        "X-Baseworks-Client": "cli/quillpath",
        ...(c.orgId ? { "X-Org-Id": c.orgId } : {}),
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...headers,
      },
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
  } catch (e) {
    throw new ApiError(0, "unreachable", `${c.url} cannot be reached (${(e as Error).message})`);
  }
  const text = await res.text();
  const data = text ? (JSON.parse(text) as Record<string, unknown>) : {};
  if (!res.ok) {
    const err = data["error"];
    const code =
      typeof err === "string" ? err : ((err as { code?: string })?.code ?? `http_${res.status}`);
    const message =
      (typeof err === "object" ? (err as { message?: string } | null)?.message : undefined) ??
      (data["message"] as string | undefined) ??
      code;
    throw new ApiError(res.status, code, message);
  }
  return data as T;
}

// ---- sign-in (auth-service's CLI flow) ----

export async function startLogin(
  url: string,
  f: typeof fetch = fetch,
): Promise<{ state: string; url: string; expires_in: number }> {
  const res = await f(`${url}/v1/auth/start`, { headers: { Accept: "application/json" } });
  if (!res.ok)
    throw new ApiError(res.status, "start_failed", `Sign-in could not start (${res.status})`);
  return (await res.json()) as { state: string; url: string; expires_in: number };
}

export async function pollLogin(
  url: string,
  state: string,
  f: typeof fetch = fetch,
): Promise<{ status: string; token?: string }> {
  const res = await f(`${url}/v1/auth/poll/${encodeURIComponent(state)}`, {
    headers: { Accept: "application/json" },
  });
  return (await res.json()) as { status: string; token?: string };
}

// ---- who, which org ----

export interface Session {
  user: { id: string; name: string };
  workspace: { id: string; name: string };
  principal: { via: string; role: string; permissions: string[] };
}
export const session = (c: Caller) => call<Session>(c, "GET", "/v1/session");

export interface OrgSummary {
  id: string;
  slug: string;
  name: string;
  role: string;
}
export async function orgs(c: Caller): Promise<OrgSummary[]> {
  return (await call<{ orgs: OrgSummary[] }>(c, "GET", "/v1/org/orgs")).orgs;
}

// ---- the connector's organization key (iam) ----

export async function createConnectorKey(
  c: Caller,
  org: string,
  name: string,
): Promise<{ id: string; secret: string }> {
  const r = await call<{ token: { id: string }; secret: string }>(
    c,
    "POST",
    `/v1/iam/orgs/${encodeURIComponent(org)}/keys`,
    { name, access: "write", role: "member" },
  );
  return { id: r.token.id, secret: r.secret };
}

export async function revokeConnectorKey(c: Caller, org: string, keyId: string): Promise<void> {
  await call(
    c,
    "DELETE",
    `/v1/iam/orgs/${encodeURIComponent(org)}/keys/${encodeURIComponent(keyId)}`,
  );
}

// ---- mail ----

export interface MailMessage {
  messageId: string;
  inReplyTo?: string;
  references?: string[];
  from: { email: string; name?: string };
  to: { email: string; name?: string }[];
  cc: { email: string; name?: string }[];
  subject: string;
  date: string;
  text?: string;
}

export interface MailResult {
  interactionId: string;
  dealId?: string;
  matched: "thread" | "tag" | "contact" | "none" | "duplicate";
  duplicate: boolean;
  suggestionId?: string;
}

export const ingest = (c: Caller, m: MailMessage) =>
  call<MailResult>(c, "POST", "/v1/mail/messages", m, {
    "Idempotency-Key": `mail-${m.messageId}`.slice(0, 200),
  });
