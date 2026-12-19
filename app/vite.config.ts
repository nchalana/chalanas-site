import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { fileURLToPath } from "node:url";

// `--mode mock` swaps Firebase for in-memory fakes so the UI can be tested without a backend.
// The marketing pages (/, /pricing, …) are static files in public/. The CRM's own entry is app.html,
// served for /app and /login; this plugin does the same in `npm run dev`.
const appRoutes = (): Plugin => ({
  name: "app-routes",
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      const path = (req.url ?? "").split("?")[0];
      if (path === "/login" || path === "/app" || path.startsWith("/app/")) req.url = "/app.html";
      else if (/^\/(pricing|resources|customers|company|demo)$/.test(path)) req.url = path + ".html";
      next();
    });
  },
});

export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), appRoutes()],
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
      input: fileURLToPath(new URL("./app.html", import.meta.url)),
      output: {
        manualChunks(id: string) {
          if (id.includes("node_modules/firebase") || id.includes("node_modules/@firebase")) return "firebase";
          if (id.includes("node_modules/react") || id.includes("node_modules/scheduler")) return "react";
        },
      },
    },
  },
}));
