import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "lib",
    minify: false,
    lib: { entry: { index: "src/index.ts", core: "src/core.ts" }, formats: ["es"] },
    rolldownOptions: { external: ["pdfjs-dist", "tesseract.js"] },
  },
});
