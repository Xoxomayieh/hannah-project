import path from "path"
import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  // Production serves the API from the same origin; do the same in `vite preview`.
  preview: { proxy: { "/api": "http://127.0.0.1:8000" } },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
})
