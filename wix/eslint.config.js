import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "node_modules/",
      "dist/",
      "public/",
      ".wrangler/",
      "coverage/",
      "worker-configuration.d.ts",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      globals: { process: "readonly", console: "readonly" },
    },
  },
  {
    // The copied storefront engine executes in the shopper's browser.
    files: ["plugin/src/engine/**/*.js"],
    languageOptions: {
      globals: { document: "readonly" },
    },
  },
  {
    // Vendored fixture bundles execute in a browser/jsdom context, not node.
    files: ["kit/test/fixtures/**/*.js"],
    languageOptions: {
      globals: {
        HTMLElement: "readonly",
        customElements: "readonly",
        document: "readonly",
        window: "readonly",
      },
    },
  },
);
