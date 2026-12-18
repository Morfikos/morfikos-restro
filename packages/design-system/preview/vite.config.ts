import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

/**
 * Component gallery: pnpm --filter @morfikos/design-system dev
 * (the dev script passes preview/ as Vite's root).
 */
export default defineConfig({
    // Relative to the root, preview/: serves assets/food and assets/icons at /food and /icons.
    publicDir: "../assets",
    plugins: [react()],
    server: { port: 5180 },
});
