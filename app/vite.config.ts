import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// `--mode mock` swaps Firebase for in-memory fakes so the UI can be tested without a backend.
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      ...(mode === "mock"
        ? {
            "firebase/app": fileURLToPath(new URL("./mock/app.ts", import.meta.url)),
            "firebase/auth": fileURLToPath(new URL("./mock/auth.ts", import.meta.url)),
            "firebase/firestore": fileURLToPath(new URL("./mock/firestore.ts", import.meta.url)),
            "firebase/functions": fileURLToPath(new URL("./mock/functions.ts", import.meta.url)),
          }
        : {}),
    },
  },
  build: {
    target: "es2022",
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/firebase") || id.includes("node_modules/@firebase")) return "firebase";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler")) return "react";
        },
      },
    },
  },
}));
