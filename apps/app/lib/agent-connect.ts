// What a person needs to connect an agent: where the api answers and a config
// to paste. The browser reaches the api only through the same-origin proxy
// (decision 50), so the public api origin comes from the server (Boot.apiUrl);
// without it, this site's origin, since the public host routes /v1/* to the api.
// Presentation only: no secret is stored here, callers pass it in and drop it.

export interface AgentEndpoints {
  /** Streamable HTTP MCP endpoint. */
  mcp: string;
  /** REST base, without a trailing slash. */
  rest: string;
}

export function agentEndpoints(apiUrl: string | null, origin: string): AgentEndpoints {
  const base = (apiUrl || origin).replace(/\/+$/, "");
  return { mcp: `${base}/v1/mcp`, rest: `${base}/v1` };
}

/** An MCP client config (the common `mcpServers` shape) over streamable HTTP with a bearer key. */
export function mcpConfig(endpoint: string, secret: string): string {
  const config = {
    mcpServers: {
      quillpath: {
        type: "http",
        url: endpoint,
        headers: { Authorization: `Bearer ${secret}` },
      },
    },
  };
  return JSON.stringify(config, null, 2);
}

/** One line of curl that reads the desk with the key. */
export function curlExample(rest: string, secret: string): string {
  return `curl -H "Authorization: Bearer ${secret}" ${rest}/desk`;
}
