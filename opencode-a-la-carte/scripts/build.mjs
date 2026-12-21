/**
 * Build script for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Produces the release artifacts under dist/: a ready-to-copy plugin folder
 * (dist/opencode-a-la-carte/) and a deterministic ZIP archive
 * (dist/opencode-a-la-carte-<version>.zip).
 *
 * WHY IT EXISTS
 * Before packaging, the build runs the same checks, linters and tests that protect the
 * repository, so a broken artifact is never created silently. The ZIP is written by the
 * project's own small zip.mjs writer, keeping the build dependency-free and reproducible.
 *
 * HOW IT WORKS
 * 1. `node scripts/build.mjs --clean` only removes dist/.
 * 2. Otherwise: clean dist/, run check -> lint -> test, copy the four plugin files and
 *    the JSON schema, write the ZIP containing the plugin files, then verify the package file
 *    list and extract the ZIP with an independent reader.
 * Any failed step throws and the top-level catch prints a clear failure message and sets
 * a nonzero exit code.
 */
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createZip } from "./zip.mjs";
import { readPackage } from "./check.mjs";

// Paths are derived from this file's location so the build works from any working directory.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
// The files OpenCode needs when loading this plugin: manifest and both plugin halves.
const pluginFiles = ["plugin.toml", "init.js", "app.js", "shared.js"];

// Remove dist/ completely so stale artifacts from older builds cannot survive.
function clean() {
    rmSync(dist, { recursive: true, force: true });
}

// Run a child command (check, lint or tests) with inherited output. A spawn error or a
// nonzero exit code aborts the build immediately.
function run(label, command, args) {
    console.log(`\n[build] ${label}: ${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status}`);
}

function main() {
    // `pnpm run clean` invokes this path; it deliberately touches only dist/.
    if (process.argv.includes("--clean")) {
        clean();
        console.log("clean: removed dist/");
        return;
    }

    // Read the version from package.json (already validated against plugin.toml by check).
    const pkg = readPackage();
    clean();
    // Quality gate: metadata/docs/syntax, lint, then plugin and project tests.
    run("check", process.execPath, [join(root, "scripts", "check.mjs")]);
    run("lint", process.execPath, [join(root, "scripts", "lint.mjs")]);
    run("test", process.execPath, [
        "--test",
        join(root, "tests", "plugin.test.mjs"),
        join(root, "tests", "project.test.mjs"),
    ]);

    // Assemble the unpacked plugin folder and copy the schema next to it for editors.
    const folder = join(dist, "opencode-a-la-carte");
    mkdirSync(folder, { recursive: true });
    for (const file of pluginFiles) cpSync(join(root, "gui", file), join(folder, file));
    cpSync(join(root, "plugin.schema.json"), join(dist, "plugin.schema.json"));

    // Read the copied files back as bytes and put them in a ZIP with paths rooted at
    // opencode-a-la-carte/ so extracting it gives one clean folder.
    const entries = pluginFiles.map((file) => ({
        name: `opencode-a-la-carte/${file}`,
        data: readFileSync(join(folder, file)),
    }));
    const zipName = `opencode-a-la-carte-${pkg.version}.zip`;
    writeFileSync(join(dist, zipName), createZip(entries));
    // Verify the actual package file list and independently extract the ZIP written above.
    run("verify artifacts", process.execPath, [join(root, "scripts", "verify-artifacts.mjs")]);
    console.log(`\nbuild: OK — dist/opencode-a-la-carte/ and dist/${zipName}`);
}

// Top-level error handling: print a single readable line and signal failure to pnpm/CI.
try {
    main();
} catch (error) {
    console.error(`\nbuild: FAILED — ${error.message}`);
    process.exitCode = 1;
}
