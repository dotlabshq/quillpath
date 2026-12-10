/* global process, URL */
import { fileURLToPath } from "node:url";

// The public website at / on quillpath.app: rendered at build time, no sign-in, no data. The app
// is apps/app under /app; the realm's pages and the APIs are other services on the same host.

// Security headers on every response (security review M6). Next's inline bootstrap and the
// theme script need 'unsafe-inline' for scripts (no nonces: pages are static); dev adds
// 'unsafe-eval' for fast refresh. Fonts are self-hosted (next/font). No page may be framed.
const dev = process.env.NODE_ENV !== "production";
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");
const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  // The image runs the standalone server (apps/web/Dockerfile). The tracing root is the
  // repository, so the output keeps the workspace layout: apps/web/server.js.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  distDir: process.env.NEXT_DIST_DIR || ".next",
  // @baseworks/ui ships TypeScript source, so Next compiles it.
  transpilePackages: ["@baseworks/ui"],
  // Lint runs from the repository root (eslint.config.js), not inside next build.
  eslint: { ignoreDuringBuilds: true },
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // The hosted service's legal pages are dotlabs's, which cover quillpath.
  async redirects() {
    return ["terms", "privacy", "refunds"].map((page) => ({
      source: `/${page}`,
      destination: `https://dotlabs.dev/${page}.html`,
      permanent: false,
    }));
  },
};

export default nextConfig;
