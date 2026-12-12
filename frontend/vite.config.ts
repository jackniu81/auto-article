import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // 后端 FastAPI 跑在 8000，前端开发态用 /api 代理过去，避免 CORS
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
});
