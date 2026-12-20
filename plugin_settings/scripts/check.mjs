import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "src", "plugin.toml");
const exampleConfigPath = join(root, "config", "opencode.example.json");
const syntaxFiles = [
    "src/init.js",
    "scripts/check.mjs",
    "scripts/build.mjs",
    "scripts/zip.mjs",
    "tests/plugin.test.mjs",
    "tests/project.test.mjs",
    "eslint.config.mjs",
];

export function readManifest() {
    const manifest = {};
    for (const rawLine of readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) {
            continue;
        }
        const match = /^([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"\s*$/.exec(line);
        if (!match) {
            throw new Error(`Unsupported plugin.toml line: ${line}`);
        }
        manifest[match[1]] = match[2];
    }
    return manifest;
}

/** Validate the manifest, example config, required files and syntax of all JS modules. */
export function checkProject() {
    const requiredFiles = [
        "src/init.js",
        "src/plugin.toml",
        "plugin.schema.json",
        "config/opencode.example.json",
        "tests/plugin.test.mjs",
        "tests/project.test.mjs",
    ];
    for (const file of requiredFiles) {
        if (!existsSync(join(root, file))) {
            throw new Error(`Required file is missing: ${file}`);
        }
    }

    const manifest = readManifest();
    const expected = {
        id: "sidebar-settings",
        name: "Sidebar Settings",
        version: "1.0.0",
        contract: "1.0",
        entry: "init.js",
    };
    for (const [key, value] of Object.entries(expected)) {
        if (manifest[key] !== value) {
            throw new Error(`plugin.toml ${key} is ${JSON.stringify(manifest[key])}, expected ${JSON.stringify(value)}`);
        }
    }
    if (!manifest.description || manifest.description.length < 10) {
        throw new Error("plugin.toml description is missing or too short");
    }

    const example = JSON.parse(readFileSync(exampleConfigPath, "utf8"));
    if (!Array.isArray(example.plugins) || !example.plugins.includes("./plugins/sidebar-settings")) {
        throw new Error("config/opencode.example.json must register ./plugins/sidebar-settings");
    }

    for (const file of syntaxFiles) {
        const result = spawnSync(process.execPath, ["--check", join(root, file)], { encoding: "utf8" });
        if (result.status !== 0) {
            throw new Error(`Syntax check failed for ${file}: ${result.stderr.trim()}`);
        }
    }

    return { manifest, files: requiredFiles, syntaxFiles };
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
