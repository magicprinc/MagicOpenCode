import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function run(label, command, args) {
    console.log(`[lint] ${label}: ${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) return { ok: false, message: result.error.message };
    return { ok: result.status === 0, message: `exit ${result.status}` };
}

const commands = [
    ["eslint", "eslint --max-warnings 0 gui tests scripts eslint.config.mjs"],
    ["biome", "biome lint gui tests scripts"],
];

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
