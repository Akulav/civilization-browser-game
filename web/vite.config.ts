import { defineConfig } from "vite";
import preact from "@preact/preset-vite";

const target = process.env.CIV_SERVER ?? "http://127.0.0.1:8080";
export default defineConfig({
  plugins: [preact()],
  build: { target: "es2022", chunkSizeWarningLimit: 700 },
  server: { port: 5173, proxy: { "/api": target, "/ws": { target: target.replace("http", "ws"), ws: true } } },
});
