import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";

export default defineConfig({
  base: "/",
  plugins: [react(), tailwindcss()],
  build: { outDir: "dist", emptyOutDir: true },
  // `npm run dev:ui` (Vite + HMR) จะส่ง /api ต่อไปยัง `wrangler pages dev` ที่พอร์ต 8788
  server: { proxy: { "/api": "http://localhost:8788" } },
});
