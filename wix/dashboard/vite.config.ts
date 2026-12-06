import { defineConfig } from "vite";

export default defineConfig({
  root: "dashboard",
  base: "./",
  build: {
    outDir: "../public/dashboard",
    emptyOutDir: true,
  },
});
