import path from "path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "."),
      // "server-only" throws outside the Next.js server bundle; tests import server code directly.
      "server-only": path.resolve(import.meta.dirname, "tests/ts/stubs/server-only.ts"),
    },
  },
  test: { include: ["tests/ts/**/*.test.ts"], environment: "node" },
});
