import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import path from "path";
import { defineConfig, loadEnv } from "vite";

/**
 * Owner dashboard (Morfikos). Runs on its own port; the guest app and the
 * kitchen/waiter app run separately. In development `/api` is forwarded to
 * the API server on `API_PORT` from the repo's root `.env`, so the browser
 * never needs CORS. Set `VITE_API_PROXY` to point at another API.
 */
export default defineConfig(({ mode }) => {
    const rootEnv = loadEnv(mode, path.resolve(import.meta.dirname, "../.."), "");
    const databaseEnv = loadEnv(mode, path.resolve(import.meta.dirname, "../../packages/database"), "");
    // Same order the API ends up with: a real environment variable, then
    // packages/database/.env (loaded first by the database package), then the root .env.
    const apiPort = process.env.API_PORT ?? databaseEnv.API_PORT ?? rootEnv.API_PORT ?? "3000";
    const apiTarget = process.env.VITE_API_PROXY ?? rootEnv.VITE_API_PROXY ?? `http://127.0.0.1:${apiPort}`;

    return {
        plugins: [react(), tailwindcss()],
        resolve: {
            alias: {
                "@": path.resolve(import.meta.dirname, "./src"),
            },
        },
        server: {
            port: 5174,
            strictPort: true,
            proxy: {
                "/api": { target: apiTarget, changeOrigin: true },
            },
        },
        preview: {
            port: 4174,
        },
    };
});
