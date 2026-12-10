// drizzle-kit generates SQL migrations from src/schema.ts. It never connects to
// a database: migrations are applied by `pnpm db:migrate` (src/migrate.ts).
import { defineConfig } from "drizzle-kit";

export default defineConfig({
  dialect: "sqlite",
  schema: "./src/schema.ts",
  out: "./migrations",
});
