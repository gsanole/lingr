import { defineConfig } from "vitest/config";

// Vitest runs everything under test/ except the files that need a real VS Code
// instance: test/integration/** and any *.vscode.test.ts (run by Mocha instead).
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/integration/**", "test/**/*.vscode.test.ts", "node_modules/**"],
    testTimeout: 20_000,
    coverage: {
      provider: "v8",
      include: ["src/core/**/*.ts"],
      reporter: ["text", "json-summary", "lcov"],
      reportsDirectory: "coverage",
      // Q-3: core engine line coverage is at least 90%.
      thresholds: { lines: 90 },
    },
  },
});
