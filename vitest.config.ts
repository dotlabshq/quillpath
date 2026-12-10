import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // One project per workspace package.
    projects: ["packages/*", "apps/*"],
  },
});
