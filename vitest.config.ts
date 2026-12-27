import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: { alias: { "@": root } },
  esbuild: { jsx: "automatic" },
  test: {
    include: ["verifier/**/*.test.ts", "verifier/**/*.test.tsx"],
    globalSetup: ["verifier/global-setup.mts"],
    // 判分要稳：HTTP 用例按文件串行，避免并发用例互相抢连接池与令牌。
    fileParallelism: false,
    testTimeout: 60000,
    hookTimeout: 180000,
    environment: "node",
    environmentMatchGlobs: [
      ["verifier/05-*.test.tsx", "jsdom"],
      ["verifier/06-*.test.tsx", "jsdom"],
    ],
  },
});
