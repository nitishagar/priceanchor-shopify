import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // test/*.test.ts covers the vendor-generated kit-integrity test so
    // `npx vitest run test/kit-integrity.test.ts` (S2-P1-L2) resolves it.
    include: ["test/unit/**/*.test.{ts,tsx}", "test/*.test.ts"],
    environment: "node",
  },
});
