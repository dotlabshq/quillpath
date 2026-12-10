/* global process, URL */
import { fileURLToPath } from "node:url";

// @baseworks/ui and @quillpath/core ship TypeScript source, so Next compiles them.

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
  // The app lives under /app on the shared host; the other paths belong to other services.
  // Next prefixes routes, links and its own assets (/app/_next/...) with it.
  basePath: "/app",
  // Its health check is therefore /app/healthz (production's flect.toml: health).
  // The image runs the standalone server (apps/app/Dockerfile). The tracing root is the
  // repository, so the output keeps the workspace layout: apps/app/server.js.
  output: "standalone",
  outputFileTracingRoot: fileURLToPath(new URL("../..", import.meta.url)),
  // A second build or dev server beside a running one (another port) needs its own output
  // folder, or the two overwrite each other's .next: NEXT_DIST_DIR=.next-alt. Next then adds
  // .next-alt/types to tsconfig's include; do not commit that line.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  transpilePackages: ["@baseworks/ui", "@quillpath/core"],
  // Lint runs from the repository root (eslint.config.js); Next 16 no longer lints in next build.
  poweredByHeader: false,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  // @quillpath/core imports "./x.js" for "./x.ts" (NodeNext style). Let webpack find the source.
  // Next 16 defaults to Turbopack; the app's scripts pass --webpack to keep this alias.
  webpack(config) {
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js"],
    };
    return config;
  },
};

export default nextConfig;
