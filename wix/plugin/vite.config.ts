import { defineConfig } from "vite";

export default defineConfig({
  root: "plugin",
  publicDir: "public",
  define: {
    __PRICEANCHOR_API_BASE__: JSON.stringify(
      process.env.PRICEANCHOR_API_BASE ?? "",
    ),
    __PRICEANCHOR_APP_ID__: JSON.stringify(
      process.env.PRICEANCHOR_APP_ID ?? "",
    ),
  },
  build: {
    outDir: "../public/plugin",
    emptyOutDir: true,
    lib: {
      entry: "src/priceanchor-wix.ts",
      formats: ["iife"],
      name: "PriceAnchorWix",
      fileName: () => "priceanchor-wix.js",
    },
  },
});
