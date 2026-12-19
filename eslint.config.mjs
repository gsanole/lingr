// @ts-check
import js from "@eslint/js";
import tseslint from "typescript-eslint";

// Coding rules from docs/build-spec.md ("Coding rules"). Each restriction below is
// enforced here so a violation fails CI. Do not disable these rules.

const networkModules = ["http", "https", "http2", "net", "tls", "dgram", "undici", "node-fetch"];
const networkPaths = networkModules.flatMap((name) =>
  [name, `node:${name}`].map((path) => ({
    name: path,
    message: "S-1: Lingr makes no network requests. Network modules are banned in src/.",
  })),
);

const execPaths = ["child_process", "node:child_process"].map((name) => ({
  name,
  importNames: ["exec", "execSync"],
  message: "Run git with an argument array: use execFile or spawn with shell: false, never exec.",
}));

const vscodePath = {
  name: "vscode",
  message: "src/core/ must stay pure: it never imports vscode.",
};

const syncPattern = {
  regex: "^(node:)?(fs|fs/promises|child_process)$",
  importNamePattern: "Sync$",
  message: "No synchronous file or process calls on the editor path (src/vscode/).",
};

/** Ban namespace and default imports of a module so named-import bans cannot be bypassed. */
const namedImportsOnly = (pattern, message) => [
  {
    selector: `ImportDeclaration[source.value=/${pattern}/] > ImportNamespaceSpecifier`,
    message,
  },
  {
    selector: `ImportDeclaration[source.value=/${pattern}/] > ImportDefaultSpecifier`,
    message,
  },
];

const srcSyntax = [
  ...namedImportsOnly(
    "^(node:)?child_process$",
    "Import child_process functions by name (execFile, spawn) so exec stays banned.",
  ),
  {
    selector: "Property[key.name='shell']:not([value.value=false])",
    message: "Processes run with shell: false only.",
  },
];

const editorSyntax = [
  ...srcSyntax,
  ...namedImportsOnly(
    "^(node:)?fs(.promises)?$",
    "Import fs functions by name in src/vscode/ so *Sync calls stay banned.",
  ),
];

const networkGlobals = ["fetch", "XMLHttpRequest", "WebSocket"].map((name) => ({
  name,
  message: "S-1: Lingr makes no network requests.",
}));

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "out/**",
      "coverage/**",
      "reports/**",
      ".vscode-test/**",
      ".stryker-tmp/**",
      "node_modules/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        project: ["./tsconfig.json", "./tsconfig.test.json", "./tsconfig.integration.json"],
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-non-null-assertion": "error",
    },
  },
  {
    files: ["**/*.{js,mjs,cjs}"],
    ...tseslint.configs.disableTypeChecked,
    languageOptions: {
      ...tseslint.configs.disableTypeChecked.languageOptions,
      globals: { process: "readonly", console: "readonly" },
    },
  },
  {
    files: ["src/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [...networkPaths, ...execPaths] }],
      "no-restricted-globals": ["error", ...networkGlobals],
      "no-restricted-syntax": ["error", ...srcSyntax],
    },
  },
  {
    files: ["src/core/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { paths: [...networkPaths, ...execPaths, vscodePath] }],
    },
  },
  {
    files: ["src/vscode/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        { paths: [...networkPaths, ...execPaths], patterns: [syncPattern] },
      ],
      "no-restricted-syntax": ["error", ...editorSyntax],
    },
  },
);
