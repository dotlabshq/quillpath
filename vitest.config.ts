import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One project per workspace package; apps/web adds its own config later.
    projects: ["packages/*", "apps/*"],
  },
});
