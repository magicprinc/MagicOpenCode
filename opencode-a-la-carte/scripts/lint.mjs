/**
 * Lint runner for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Runs ESLint (JavaScript correctness rules from eslint.config.mjs) and Biome (a second,
 * fast lint pass). The versions are pinned as dev-only npm dependencies so local and CI runs
 * use the same tools; `npm run lint` puts node_modules/.bin first on PATH. A machine that
 * already has these CLIs on PATH can still run the script directly.
 *
 * WHY IT EXISTS
 * Linting stays outside the published package (devDependencies are not shipped in the
 * tarball) and runs both tools through a shell; PowerShell on Windows, `sh` elsewhere. It
 * stops at the first failure so a broken lint result is never hidden by a later success.
 */
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Project root, so the linters always inspect this project regardless of where npm runs.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Run one shell command from the project root and convert both spawn errors and a nonzero
// exit code into a simple { ok, message } result for the caller below.
function run(label, command, args) {
    console.log(`[lint] ${label}: ${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) return { ok: false, message: result.error.message };
    return { ok: result.status === 0, message: `exit ${result.status}` };
}

// [label, shell command] pairs. ESLint must produce zero warnings; both linters cover
// the plugin, tests, scripts and the ESLint config itself.
const commands = [
    ["eslint", "eslint --max-warnings 0 gui tests scripts eslint.config.mjs"],
    ["biome", "biome lint gui tests scripts"],
];

// Run each linter in order. On Windows invoke PowerShell 7 (`pwsh`) because plain `sh`
// may not be present; on other systems use `sh -c`. Stop on the first failure and set a
// failure exit code for npm/CI.
for (const [label, shellCommand] of commands) {
    const result =
        process.platform === "win32"
            ? run(label, "pwsh", ["-NoProfile", "-NonInteractive", "-Command", shellCommand])
            : run(label, "sh", ["-c", shellCommand]);
    if (!result.ok) {
        console.error(`lint: FAILED — ${label}: ${result.message}`);
        process.exitCode = 1;
        break;
    }
}
