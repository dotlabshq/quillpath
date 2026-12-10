import { describe, expect, it } from "vitest";
import { parse } from "./mail.ts";
import { plist, unit } from "./service.ts";

const RAW = [
  "Message-ID: <abc123@client.test>",
  "In-Reply-To: <prev@acme.test>",
  "References: <first@acme.test> <prev@acme.test>",
  'From: "Laura Client" <Laura@Client.test>',
  "To: Ada <ada@acme.test>",
  "Cc: crm@acme.test, Team: bo@acme.test, eve@acme.test;",
  "Subject: Re: Proposal [deal_0123456789abcdef]",
  "Date: Thu, 12 Nov 2026 09:00:00 +0300",
  "Content-Type: text/plain; charset=utf-8",
  "",
  "Could you send the proposal by Friday?",
  "",
].join("\r\n");

describe("a mail message as quillpath takes it", () => {
  it("keeps the ids bare, the addresses lower-case, groups opened, the date in UTC", async () => {
    const m = await parse(RAW);
    expect(m).toEqual({
      messageId: "abc123@client.test",
      inReplyTo: "prev@acme.test",
      references: ["first@acme.test", "prev@acme.test"],
      from: { email: "laura@client.test", name: "Laura Client" },
      to: [{ email: "ada@acme.test", name: "Ada" }],
      cc: [{ email: "crm@acme.test" }, { email: "bo@acme.test" }, { email: "eve@acme.test" }],
      subject: "Re: Proposal [deal_0123456789abcdef]",
      date: "2026-11-12T06:00:00.000Z",
      text: "Could you send the proposal by Friday?",
    });
  });

  it("a message without a sender or a Message-ID is not sent", async () => {
    expect(await parse("Subject: nothing\r\n\r\nbody\r\n")).toBeNull();
  });
});

describe("the background service", () => {
  it("launchd runs connect, keeps it alive and logs to the file", () => {
    const p = plist(["/usr/bin/node", "/x/quillpath.js", "connect"], "/h/.quillpath/connect.log", {
      QUILLPATH_HOME: "/h/.quillpath",
    });
    expect(p).toContain("<string>connect</string>");
    expect(p).toContain("<key>KeepAlive</key><true/>");
    expect(p).toContain("<string>/h/.quillpath/connect.log</string>");
    expect(p).toContain("<key>QUILLPATH_HOME</key><string>/h/.quillpath</string>");
  });

  it("systemd restarts it and starts with the user's session", () => {
    const u = unit(["/usr/bin/node", "/x/quillpath.js", "connect"], {
      QUILLPATH_HOME: "/h/.quillpath",
    });
    expect(u).toContain("ExecStart=/usr/bin/node /x/quillpath.js connect");
    expect(u).toContain("Restart=always");
    expect(u).toContain("WantedBy=default.target");
  });
});
