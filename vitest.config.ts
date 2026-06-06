import { defineConfig } from "vitest/config";
import path from "node:path";

// Config isolada — NÃO herda o vite.config.ts (plugins TanStack Start/Lovable
// não devem rodar durante testes unitários).
export default defineConfig({
  resolve: {
    alias: { "@": path.resolve(__dirname, "./src") },
  },
  test: {
    include: ["src/**/*.test.ts", "supabase/functions/**/*.test.ts"],
    environment: "node",
  },
});
