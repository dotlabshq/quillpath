import { describe, expect, it } from "vitest";
import { agentEndpoints, curlExample, mcpConfig } from "./agent-connect";
import { relativeTime } from "./i18n";

describe("agent connection details", () => {
  it("uses the server's public api origin, else this site's", () => {
    expect(agentEndpoints("https://api.example.com/", "https://app.example.com")).toEqual({
      mcp: "https://api.example.com/v1/mcp",
      rest: "https://api.example.com/v1",
    });
    expect(agentEndpoints(null, "https://app.example.com").mcp).toBe(
      "https://app.example.com/v1/mcp",
    );
  });

  it("fills the key into the MCP config and the curl line", () => {
    const config = JSON.parse(mcpConfig("https://x.test/v1/mcp", "bwt_dev_abc")) as {
      mcpServers: { quillpath: { type: string; url: string; headers: Record<string, string> } };
    };
    expect(config.mcpServers.quillpath).toEqual({
      type: "http",
      url: "https://x.test/v1/mcp",
      headers: { Authorization: "Bearer bwt_dev_abc" },
    });
    expect(curlExample("https://x.test/v1", "bwt_dev_abc")).toBe(
      'curl -H "Authorization: Bearer bwt_dev_abc" https://x.test/v1/desk',
    );
  });

  it("relative times in both languages", () => {
    const now = new Date("2026-11-11T12:00:00Z");
    expect(relativeTime("en", "2026-11-11T09:00:00Z", now)).toBe("3 hours ago");
    expect(relativeTime("en", "2026-11-10T12:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("tr", "2026-11-10T12:00:00Z", now)).toBe("dün");
    expect(relativeTime("en", "2026-11-11T11:59:40Z", now)).toBe("now");
  });
});
