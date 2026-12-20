// Dependency-free ESLint config using the globally installed ESLint CLI.
export default [{
  files: ["app/**/*.js", "app/**/*.mjs", "tests/**/*.mjs", "scripts/**/*.mjs", "eval/**/*.mjs"],
  languageOptions: {
    ecmaVersion: 2026,
    sourceType: "module",
    globals: {
      console: "readonly", process: "readonly", Buffer: "readonly", URL: "readonly", URLSearchParams: "readonly",
      AbortSignal: "readonly", fetch: "readonly", Headers: "readonly", Response: "readonly",
      TextDecoder: "readonly", TextEncoder: "readonly", setTimeout: "readonly", clearTimeout: "readonly",
      structuredClone: "readonly",
    },
  },
  linterOptions: { reportUnusedDisableDirectives: "error" },
  rules: {
    "no-undef": "error", "no-unused-vars": "error", "no-unreachable": "error",
    "no-constant-condition": "error", "no-dupe-keys": "error", "no-dupe-args": "error",
    "no-redeclare": "error", "eqeqeq": "error", "prefer-const": "error",
    "no-unsafe-finally": "error", "no-unsafe-optional-chaining": "error",
    "no-import-assign": "error", "no-self-assign": "error", "no-throw-literal": "error",
    "use-isnan": "error", "valid-typeof": "error",
  },
}];
