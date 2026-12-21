/**
 * Project self-check for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * A small validation script that answers one question: is this folder still a complete,
 * consistent and publishable OpenCode plugin?
 *
 * WHY IT EXISTS
 * A plugin is more than the two JavaScript files. Its manifest (gui/plugin.toml), package
 * metadata (package.json), example config, README install instructions, required files
 * and JavaScript syntax all have to agree. This script catches accidental drift before a
 * release, and the tests import its helpers so the same rules are exercised automatically.
 *
 * HOW IT WORKS
 * - Reads gui/plugin.toml with a tiny parser for the simple TOML subset the manifest uses
 *   (string, array and boolean values), avoiding a third-party TOML dependency.
 * - Checks expected manifest fields, capabilities, package metadata and included files.
 * - Checks that the example config and README still document installation and setup.
 * - Runs `node --check` on every JavaScript file to catch syntax errors without executing it.
 *
 * It can be run directly with `pnpm run check` or imported by build.mjs and tests.
 */
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

// Resolve the project root relative to this script, so the check works from any cwd.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "gui", "plugin.toml");
const packagePath = join(root, "package.json");
// Every JavaScript file that must remain syntactically valid. Adding a new JS file to the
// project should add it here too so the check covers it.
const syntaxFiles = [
    "gui/app.js",
    "gui/init.js",
    "gui/shared.js",
    "scripts/check.mjs",
    "scripts/build.mjs",
    "scripts/lint.mjs",
    "scripts/verify-artifacts.mjs",
    "scripts/zip.mjs",
    "tests/plugin.test.mjs",
    "tests/project.test.mjs",
    "eslint.config.mjs",
];

// Parse the small value formats used in gui/plugin.toml: "quoted strings", arrays of
// values and true/false. Anything else is treated as an error, which keeps the manifest
// format honest instead of silently ignoring an unexpected line.
function parseValue(raw) {
    const value = raw.trim();
    if (value.startsWith('"') && value.endsWith('"')) return JSON.parse(value);
    if (value.startsWith("[") && value.endsWith("]")) {
        const inner = value.slice(1, -1).trim();
        if (!inner) return [];
        return inner.split(",").map((part) => parseValue(part));
    }
    throw new Error(`Unsupported plugin.toml value: ${raw}`);
}

/** Read gui/plugin.toml into a plain object (key -> parsed value). */
export function readManifest() {
    const manifest = {};
    for (const rawLine of readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        // Skip blank lines and comments starting with '#'.
        if (!line || line.startsWith("#")) continue;
        // Accept only "key = value" lines; reject anything else so typos are visible.
        const match = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
        if (!match) throw new Error(`Unsupported plugin.toml line: ${line}`);
        manifest[match[1]] = parseValue(match[2]);
    }
    return manifest;
}

/** Read package.json as parsed JSON. */
export function readPackage() {
    return JSON.parse(readFileSync(packagePath, "utf8"));
}

/** Validate the manifest, package metadata, required files, README install docs and JS syntax. */
export function checkProject() {
    // These files are part of the project contract: without any one of them the repository
    // is incomplete for users or maintainers.
    const requiredFiles = [
        "gui/plugin.toml",
        "gui/init.js",
        "gui/app.js",
        "gui/shared.js",
        "plugin.schema.json",
        "package.json",
        "README.md",
        "LICENSE",
        "CHANGELOG.md",
        "config/opencode.example.json",
        "docs/PUBLISHING.md",
        "scripts/build.mjs",
        "scripts/zip.mjs",
        "tests/plugin.test.mjs",
        "tests/project.test.mjs",
    ];
    for (const file of requiredFiles) {
        if (!existsSync(join(root, file))) throw new Error(`Required file is missing: ${file}`);
    }

    // The manifest and package.json must describe the same plugin. Keep the contract
    // version here in sync with the OpenCode plugin API the plugin was written for.
    const manifest = readManifest();
    const pkg = readPackage();
    const expected = {
        id: "opencode-a-la-carte",
        name: "opencode-a-la-carte",
        version: pkg.version,
        contract: "1.22",
        entry: "init.js",
        app: "app.js",
        license: "MIT",
    };
    for (const [key, value] of Object.entries(expected)) {
        if (manifest[key] !== value) {
            throw new Error(`plugin.toml ${key} is ${JSON.stringify(manifest[key])}, expected ${JSON.stringify(value)}`);
        }
    }
    // A short or missing description makes the plugin hard to identify in OpenCode's UI.
    if (!manifest.description || manifest.description.length < 10) throw new Error("plugin.toml description is missing or too short");
    // Capabilities are deliberately limited to these three documented features:
    // "process" for the tuning-panel shortcut and external app launchers, "terminal" for the
    // right-side Terminal panel, and "embeds" for the right-side Browser panel. Reject any
    // accidental extra capability.
    if (JSON.stringify(manifest.capabilities) !== JSON.stringify(["process", "terminal", "embeds"])) {
        throw new Error("plugin.toml capabilities must be exactly [\"process\", \"terminal\", \"embeds\"]");
    }

    // Check the package metadata. The "./gui-experimental" export is how OpenCode
    // Desktop discovers gui/plugin.toml, and "files" controls what the package publishes.
    const pkgExpected = {
        name: "opencode-a-la-carte",
        version: manifest.version,
        license: "MIT",
    };
    for (const [key, value] of Object.entries(pkgExpected)) {
        if (pkg[key] !== value) throw new Error(`package.json ${key} is ${JSON.stringify(pkg[key])}, expected ${JSON.stringify(value)}`);
    }
    if (pkg.exports?.["./gui-experimental"] !== "./gui/plugin.toml") {
        throw new Error('package.json exports["./gui-experimental"] must be "./gui/plugin.toml"');
    }
    // The "gui" folder entry includes shared.js alongside both plugin halves in the package.
    for (const required of ["gui", "README.md", "LICENSE", "plugin.schema.json"]) {
        if (!Array.isArray(pkg.files) || !pkg.files.includes(required)) {
            throw new Error(`package.json files must include ${required}`);
        }
    }
    // OpenCode Desktop registers the @opencode/plugin module inside its own runtime, so the
    // package needs no runtime dependencies. Only pinned lint tools are devDependencies,
    // and those never ship in the published tarball.
    if (pkg.dependencies && Object.keys(pkg.dependencies).length > 0) {
        throw new Error("package.json must not declare runtime dependencies (the host provides @opencode/plugin)");
    }

    // The example must register this package using OpenCode's object form so the utilities
    // option can live beside the plugin entry in the user's own opencode.json(c).
    const example = JSON.parse(readFileSync(join(root, "config/opencode.example.json"), "utf8"));
    const exampleEntry = Array.isArray(example.plugins)
        ? example.plugins.find((entry) => (typeof entry === "string" ? entry : entry?.package) === "opencode-a-la-carte")
        : null;
    if (!exampleEntry || typeof exampleEntry !== "object" || !exampleEntry.options?.utilities) {
        throw new Error("config/opencode.example.json must register opencode-a-la-carte with options.utilities");
    }

    // Keep the published README honest: it must still contain install, manual install,
    // uninstall and capability documentation instead of losing those sections in an edit.
    const readme = readFileSync(join(root, "README.md"), "utf8");
    for (const requiredText of [
        "opencode plugin add opencode-a-la-carte",
        "Manual install",
        "Uninstall",
        "capabilities",
        "process",
        "utilities",
        "Copy Project Path",
    ]) {
        if (!readme.includes(requiredText)) throw new Error(`README.md must document installation/setup: missing ${JSON.stringify(requiredText)}`);
    }

    // Parse every JS file with Node itself. `--check` only checks syntax, so this is safe
    // and does not load/execute plugin code or tests.
    for (const file of syntaxFiles) {
        const result = spawnSync(process.execPath, ["--check", join(root, file)], { encoding: "utf8" });
        if (result.status !== 0) throw new Error(`Syntax check failed for ${file}: ${result.stderr.trim()}`);
    }

    // Return the gathered metadata so tests and build.mjs can reuse the parsed values.
    return { manifest, packageJson: pkg, files: requiredFiles, syntaxFiles };
}

// Only run the full check and print a summary when this file is executed directly.
// Importing it from tests/build.mjs skips this block and exposes the helpers above.
const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
    try {
        const result = checkProject();
        console.log(`check: OK — ${result.manifest.id} ${result.manifest.version}, ${result.syntaxFiles.length} JS files parse`);
    } catch (error) {
        console.error(`check: FAILED — ${error.message}`);
        // Set a non-zero exit code instead of calling process.exit(), so error output flushes.
        process.exitCode = 1;
    }
}
