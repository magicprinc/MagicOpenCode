/**
 * Release artifact verifier for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Checks the two things users receive: the npm package file list and the manual-install ZIP.
 * It runs after `npm run build` and is also a CI step after the build.
 *
 * WHY IT EXISTS
 * A build can succeed while leaving a helper file out of the ZIP or shipping tests in the npm
 * tarball. `npm pack --dry-run --json` lists the exact npm members. For the ZIP, this script
 * extracts the actual archive with an independent reader (.NET Expand-Archive via PowerShell on
 * Windows, Python's zipfile elsewhere) and compares every extracted byte with `gui/`.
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
const expectedNpmFiles = [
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

function verifyNpmFiles() {
    // Run npm's JS entry point with the current Node binary. That avoids the Windows .cmd shim
    // (and shell quoting) while using the exact npm that runs this build.
    const candidates = [
        process.env.npm_execpath,
        join(dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js"),
    ];
    const npmCli = candidates.find((candidate) => candidate && /\.(?:c?js|mjs)$/.test(candidate) && existsSync(candidate));
    if (!npmCli) throw new Error("could not locate npm-cli.js next to Node; cannot inspect npm package members");
    const packed = spawnSync(process.execPath, [npmCli, "pack", "--dry-run", "--json", "--ignore-scripts"], {
        cwd: root,
        encoding: "utf8",
        timeout: 60000,
    });
    if (packed.error) throw packed.error;
    if (packed.status !== 0) throw new Error(`npm pack --dry-run failed: ${(packed.stderr || packed.stdout).trim()}`);
    let parsed;
    try {
        parsed = JSON.parse(packed.stdout.trim());
    } catch (error) {
        throw new Error(`npm pack --dry-run did not return JSON: ${error.message}`);
    }
    // npm versions return either [{ name, files }] or { "<name>": { files } } for --json.
    const report = Array.isArray(parsed) ? parsed[0] : Object.values(parsed)[0];
    const npmFiles = (report?.files ?? []).map((file) => file.path).sort();
    if (JSON.stringify(npmFiles) !== JSON.stringify(expectedNpmFiles)) {
        throw new Error(`npm package members differ: expected ${JSON.stringify(expectedNpmFiles)}, got ${JSON.stringify(npmFiles)}`);
    }
}

function verifyZip() {
    const zipPath = join(root, "dist", `opencode-a-la-carte-${pkg.version}.zip`);
    if (!existsSync(zipPath)) throw new Error(`ZIP is missing: ${zipPath}; run npm run build first`);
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
    verifyNpmFiles();
    verifyZip();
    console.log(`verify: OK — ${expectedNpmFiles.length} npm files; ZIP extracted and ${pluginFiles.length} plugin files match gui/`);
} catch (error) {
    console.error(`verify: FAILED — ${error.message}`);
    process.exitCode = 1;
}
