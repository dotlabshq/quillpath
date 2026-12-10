import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Invariant 1: only packages/db talks to the database. Everything else reaches
// it through `forOrg(db, orgId)` from @quillpath/db.
const DATABASE_CLIENTS = {
  paths: [
    {
      name: "@libsql/client",
      message: "Only packages/db may use the database client; use forOrg() from @quillpath/db.",
    },
    {
      name: "drizzle-orm",
      message: "Only packages/db may use drizzle; use forOrg() from @quillpath/db.",
    },
  ],
  patterns: [
    {
      group: ["@libsql/*", "drizzle-orm/*", "drizzle-kit", "drizzle-kit/*", "libsql", "libsql/*"],
      message: "Only packages/db may use the database client; use forOrg() from @quillpath/db.",
    },
  ],
};

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/.next-*/**",
      "**/next-env.d.ts",
      "coverage/**",
      "prototype/**",
      ".data/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "no-restricted-imports": ["error", DATABASE_CLIENTS],
    },
  },
  {
    files: ["packages/db/**"],
    rules: { "no-restricted-imports": "off" },
  },
);
