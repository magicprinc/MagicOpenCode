import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "gui", "plugin.toml");
const packagePath = join(root, "package.json");
const syntaxFiles = [
    "gui/app.js",
    "gui/init.js",
    "scripts/check.mjs",
    "scripts/build.mjs",
    "scripts/zip.mjs",
    "tests/plugin.test.mjs",
    "tests/project.test.mjs",
    "eslint.config.mjs",
];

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

export function readManifest() {
    const manifest = {};
    for (const rawLine of readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const match = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec(line);
        if (!match) throw new Error(`Unsupported plugin.toml line: ${line}`);
        manifest[match[1]] = parseValue(match[2]);
    }
    return manifest;
}

export function readPackage() {
    return JSON.parse(readFileSync(packagePath, "utf8"));
}

/** Validate the manifest, npm metadata, required files, README install docs and JS syntax. */
export function checkProject() {
    const requiredFiles = [
        "gui/plugin.toml",
        "gui/init.js",
        "gui/app.js",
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
    if (!manifest.description || manifest.description.length < 10) throw new Error("plugin.toml description is missing or too short");
    if (JSON.stringify(manifest.capabilities) !== JSON.stringify(["process"])) {
        throw new Error("plugin.toml capabilities must be exactly [\"process\"] (documented tuning-panel fallback)");
    }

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
    for (const required of ["gui", "README.md", "LICENSE", "plugin.schema.json"]) {
        if (!Array.isArray(pkg.files) || !pkg.files.includes(required)) {
            throw new Error(`package.json files must include ${required}`);
        }
    }
    if (!pkg.dependencies?.["@opencode/plugin"]) throw new Error("package.json must depend on @opencode/plugin");

    const example = JSON.parse(readFileSync(join(root, "config/opencode.example.json"), "utf8"));
    if (!Array.isArray(example.plugins) || !example.plugins.includes("opencode-a-la-carte")) {
        throw new Error("config/opencode.example.json must register opencode-a-la-carte");
    }

    const readme = readFileSync(join(root, "README.md"), "utf8");
    for (const requiredText of [
        "opencode plugin add opencode-a-la-carte",
        "Manual install",
        "Uninstall",
        "capabilities",
        "process",
    ]) {
        if (!readme.includes(requiredText)) throw new Error(`README.md must document installation/setup: missing ${JSON.stringify(requiredText)}`);
    }

    for (const file of syntaxFiles) {
        const result = spawnSync(process.execPath, ["--check", join(root, file)], { encoding: "utf8" });
        if (result.status !== 0) throw new Error(`Syntax check failed for ${file}: ${result.stderr.trim()}`);
    }

    return { manifest, packageJson: pkg, files: requiredFiles, syntaxFiles };
}

const entry = process.argv[1] ? resolve(process.argv[1]) : "";
if (entry === fileURLToPath(import.meta.url)) {
    try {
        const result = checkProject();
        console.log(`check: OK — ${result.manifest.id} ${result.manifest.version}, ${result.syntaxFiles.length} JS files parse`);
    } catch (error) {
        console.error(`check: FAILED — ${error.message}`);
        process.exitCode = 1;
    }
}
