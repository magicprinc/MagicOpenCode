/**
 * Release artifact verifier for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Checks the two things users receive: the package file list and the manual-install ZIP.
 * It runs after `pnpm run build` and is also a CI step after the build.
 *
 * WHY IT EXISTS
 * A build can succeed while leaving a helper file out of the ZIP or shipping tests in the
 * package tarball. `pnpm pack --dry-run --json` lists the exact package members. For the ZIP, this
 * script extracts the actual archive with an independent reader (.NET Expand-Archive via
 * PowerShell on Windows, Python's zipfile elsewhere) and compares every extracted byte with `gui/`.
 *
 * Failure throws with a clear message so the top-level handler exits nonzero.
 */
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const expectedPackageFiles = [
    "LICENSE",
    "README.md",
    "gui/app.js",
    "gui/init.js",
    "gui/plugin.toml",
    "gui/shared.js",
    "package.json",
    "plugin.schema.json",
].sort();
const pluginFiles = ["plugin.toml", "init.js", "app.js", "shared.js"];

function walk(dir) {
    const out = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) out.push(...walk(full));
        else out.push(full);
    }
    return out;
}

function pnpmInvocation() {
    // When run through `pnpm run`, npm_execpath points at pnpm's own executable (or JS entry on
    // some installs). Prefer it so the check uses the exact pnpm that runs this build; fall back
    // to `pnpm` on PATH when the script is run directly.
    const execPath = process.env.npm_execpath;
    if (execPath && existsSync(execPath)) {
        if (/\.(?:c?js|mjs)$/.test(execPath)) {
            return { command: process.execPath, args: [execPath, "pack"] };
        }
        return { command: execPath, args: ["pack"] };
    }
    return {
        command: process.platform === "win32" ? "pnpm.cmd" : "pnpm",
        args: ["pack"],
        shell: process.platform === "win32",
    };
}

function verifyPackageFiles() {
    const invocation = pnpmInvocation();
    const packed = spawnSync(invocation.command, [...invocation.args, "--dry-run", "--json", "--ignore-scripts"], {
        cwd: root,
        encoding: "utf8",
        timeout: 60000,
        shell: Boolean(invocation.shell),
    });
    if (packed.error) throw packed.error;
    if (packed.status !== 0) throw new Error(`pnpm pack --dry-run failed: ${(packed.stderr || packed.stdout).trim()}`);
    let parsed;
    try {
        parsed = JSON.parse(packed.stdout.trim());
    } catch (error) {
        throw new Error(`pnpm pack --dry-run did not return JSON: ${error.message}`);
    }
    // pnpm returns { name, version, files: [{ path }] }; accept an array or name-keyed report too
    // so the check stays readable across pnpm/npm output shapes.
    const report = Array.isArray(parsed) ? parsed[0] : parsed?.files ? parsed : Object.values(parsed)[0];
    const packageFiles = (report?.files ?? []).map((file) => file.path).sort();
    if (JSON.stringify(packageFiles) !== JSON.stringify(expectedPackageFiles)) {
        throw new Error(`package members differ: expected ${JSON.stringify(expectedPackageFiles)}, got ${JSON.stringify(packageFiles)}`);
    }
}

function verifyZip() {
    const zipPath = join(root, "dist", `opencode-a-la-carte-${pkg.version}.zip`);
    if (!existsSync(zipPath)) throw new Error(`ZIP is missing: ${zipPath}; run pnpm run build first`);
    const temp = mkdtempSync(join(tmpdir(), "opencode-a-la-carte-zip-"));
    try {
        // Expand-Archive uses .NET's ZIP reader, independent of our ZIP writer. The archive and
        // destination paths go through environment variables, so no path is parsed as script.
        const extracted =
            process.platform === "win32"
                ? spawnSync(
                      "pwsh",
                      [
                          "-NoProfile",
                          "-NonInteractive",
                          "-Command",
                          "Expand-Archive -LiteralPath $env:ALC_ZIP -DestinationPath $env:ALC_DEST -Force",
                      ],
                      { encoding: "utf8", timeout: 30000, env: { ...process.env, ALC_ZIP: zipPath, ALC_DEST: temp } },
                  )
                : spawnSync("python3", ["-m", "zipfile", "-e", zipPath, temp], { encoding: "utf8", timeout: 30000 });
        if (extracted.error) throw extracted.error;
        if (extracted.status !== 0) {
            throw new Error(`independent ZIP extraction failed: ${(extracted.stderr || extracted.stdout).trim()}`);
        }
        const actualFiles = walk(temp)
            .map((file) => relative(temp, file).replace(/\\/g, "/"))
            .sort();
        const expectedZipFiles = pluginFiles.map((name) => `opencode-a-la-carte/${name}`).sort();
        if (JSON.stringify(actualFiles) !== JSON.stringify(expectedZipFiles)) {
            throw new Error(`ZIP members differ: expected ${JSON.stringify(expectedZipFiles)}, got ${JSON.stringify(actualFiles)}`);
        }
        for (const name of pluginFiles) {
            const expectedBytes = readFileSync(join(root, "gui", name));
            const actualBytes = readFileSync(join(temp, "opencode-a-la-carte", name));
            if (!expectedBytes.equals(actualBytes)) throw new Error(`ZIP member opencode-a-la-carte/${name} differs from gui/${name}`);
        }
    } finally {
        rmSync(temp, { recursive: true, force: true });
    }
}

try {
    verifyPackageFiles();
    verifyZip();
    console.log(`verify: OK — ${expectedPackageFiles.length} package files; ZIP extracted and ${pluginFiles.length} plugin files match gui/`);
} catch (error) {
    console.error(`verify: FAILED — ${error.message}`);
    process.exitCode = 1;
}
