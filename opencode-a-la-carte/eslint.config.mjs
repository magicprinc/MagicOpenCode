/**
 * ESLint configuration for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * A "flat config" read by ESLint when `pnpm run lint` checks the project. It declares two
 * groups of JavaScript files because they run in different module systems and see
 * different global variables.
 *
 * WHY IT EXISTS
 * The pinned dev-only ESLint CLI checks the project in local runs and CI. These rules catch
 * common JavaScript mistakes (using an undeclared variable, leaving an unused variable,
 * unreachable code, accidental `==` coercion, and similar) before they reach users.
 * Warnings are treated as failures by scripts/lint.mjs.
 */
export default [
  {
    // Plugin files use CommonJS (`require` / `module.exports`) because OpenCode loads
    // them through a require-style module loader (Psychoscript in Desktop). Timers and
    // task scheduling are provided by the Desktop host.
    files: ["gui/**/*.js"],
    languageOptions: {
      ecmaVersion: 2026,
      sourceType: "commonjs",
      globals: {
        require: "readonly",
        module: "readonly",
        task: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
    // Report comments that disable a rule when the disable is no longer needed, so stale
    // suppressions do not accumulate.
    linterOptions: { reportUnusedDisableDirectives: "error" },
    // Core correctness rules only; no stylistic formatting rules, so hand formatting and
    // comments are never rejected. Scripts and tests repeat the same set for their context.
    rules: {
      "no-undef": "error",
      "no-unused-vars": "error",
      "no-unreachable": "error",
      "no-constant-condition": "error",
      "no-dupe-keys": "error",
      "no-dupe-args": "error",
      "no-redeclare": "error",
      eqeqeq: "error",
      "prefer-const": "error",
      "no-unsafe-finally": "error",
      "no-unsafe-optional-chaining": "error",
      "no-import-assign": "error",
      "no-self-assign": "error",
      "no-throw-literal": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
    },
  },
  {
    // Tests, build/check scripts and this config are ES modules (`.mjs`), which may use
    // import/export and Node globals such as process, console, Buffer and timers.
    files: ["tests/**/*.mjs", "scripts/**/*.mjs", "eslint.config.mjs"],
    languageOptions: {
      ecmaVersion: 2026,
      sourceType: "module",
      globals: {
        console: "readonly",
        process: "readonly",
        Buffer: "readonly",
        URL: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
      },
    },
    linterOptions: { reportUnusedDisableDirectives: "error" },
    // Same correctness rule set as the plugin block above (kept duplicated so each file
    // group is self-contained and easy to read).
    rules: {
      "no-undef": "error",
      "no-unused-vars": "error",
      "no-unreachable": "error",
      "no-constant-condition": "error",
      "no-dupe-keys": "error",
      "no-dupe-args": "error",
      "no-redeclare": "error",
      eqeqeq: "error",
      "prefer-const": "error",
      "no-unsafe-finally": "error",
      "no-unsafe-optional-chaining": "error",
      "no-import-assign": "error",
      "no-self-assign": "error",
      "no-throw-literal": "error",
      "use-isnan": "error",
      "valid-typeof": "error",
    },
  },
];
