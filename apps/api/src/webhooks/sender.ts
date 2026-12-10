// The HTTP sender for webhook deliveries: node:http(s) with a guarded DNS
// lookup, so the address checked is the address connected to (no rebinding
// between check and connect). No redirects are followed (a 3xx is a failed
// delivery), the response body is read and dropped (at most 64 KiB), and a
// request gives up when the timeout passes, from start to the end of the
// response (a total deadline, not an idle timer: a receiver that trickles bytes
// is cut off too).

import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import type { WebhookSender } from "@quillpath/core";
import { isPrivateAddress } from "./address.ts";

export const REFUSED = "refused: private or loopback address";

function guardedLookup(allowLocal: boolean): LookupFunction {
  return (hostname, options, callback) => {
    dnsLookup(hostname, { ...options, all: true }, (err, addresses: LookupAddress[]) => {
      if (err) return callback(err, "", 0);
      const list = addresses ?? [];
      if (!allowLocal && list.some((a) => isPrivateAddress(a.address)))
        return callback(Object.assign(new Error(REFUSED), { code: "EREFUSED" }), "", 0);
      if ((options as { all?: boolean }).all)
        return (callback as never as (e: null, a: LookupAddress[]) => void)(null, list);
      const first = list[0];
      if (!first) return callback(new Error("the host does not resolve"), "", 0);
      callback(null, first.address, first.family);
    });
  };
}

const MAX_RESPONSE_BYTES = 64 * 1024;

export function httpSender(options: { allowLocal: boolean; timeoutMs?: number }): WebhookSender {
  const timeoutMs = options.timeoutMs ?? 10_000;
  const lookup = guardedLookup(options.allowLocal);
  return {
    send: ({ url, headers, body }) =>
      new Promise((resolve, reject) => {
        const u = new URL(url);
        const host = u.hostname.replace(/^\[|\]$/g, "");
        if (
          !options.allowLocal &&
          (u.protocol !== "https:" || (isIP(host) && isPrivateAddress(host)))
        )
          return reject(
            new Error(u.protocol !== "https:" ? "refused: https is required" : REFUSED),
          );
        const request = u.protocol === "https:" ? httpsRequest : httpRequest;
        const req = request(
          u,
          {
            method: "POST",
            headers: { ...headers, "Content-Length": String(Buffer.byteLength(body)) },
            timeout: timeoutMs,
            lookup,
          },
          (res) => {
            let read = 0;
            res.on("data", (chunk: Buffer) => {
              read += chunk.length;
              // The status is all a delivery needs: a long body ends the request.
              if (read > MAX_RESPONSE_BYTES) {
                clearTimeout(deadline);
                resolve({ status: res.statusCode ?? 0 });
                req.destroy();
              }
            });
            res.on("end", () => {
              clearTimeout(deadline);
              resolve({ status: res.statusCode ?? 0 });
            });
            res.on("error", reject);
          },
        );
        const deadline = setTimeout(
          () => req.destroy(new Error(`timeout after ${timeoutMs} ms`)),
          timeoutMs,
        );
        req.on("timeout", () => req.destroy(new Error(`timeout after ${timeoutMs} ms`)));
        req.on("error", (err) => {
          clearTimeout(deadline);
          reject(err);
        });
        req.on("close", () => clearTimeout(deadline));
        req.end(body);
      }),
  };
}
