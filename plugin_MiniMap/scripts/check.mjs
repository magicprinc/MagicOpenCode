import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const manifestPath = join(root, "src", "plugin.toml");
const syntaxFiles = ["src/init.js", "src/model.js", "scripts/check.mjs", "tests/model.test.mjs", "tests/plugin.test.mjs"];

export function readManifest() {
    const manifest = {};
    for (const rawLine of readFileSync(manifestPath, "utf8").split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith("#")) continue;
        const match = /^([A-Za-z0-9_-]+)\s*=\s*"([^"]*)"\s*$/.exec(line);
        if (!match) throw new Error(`Unsupported plugin.toml line: ${line}`);
        manifest[match[1]] = match[2];
    }
    return manifest;
}

export function checkProject() {
    const required = [
        "src/init.js",
        "src/model.js",
        "src/plugin.toml",
        "plugin.schema.json",
        "config/opencode.example.json",
        "tests/model.test.mjs",
        "tests/plugin.test.mjs",
        "README.md",
    ];
    for (const file of required) {
        if (!existsSync(join(root, file))) throw new Error(`Required file is missing: ${file}`);
    }

    const manifest = readManifest();
    const expected = {
        id: "timeline-minimap",
        name: "Timeline Minimap",
        version: "0.1.0",
        contract: "1.22",
        entry: "init.js",
    };
    for (const [key, value] of Object.entries(expected)) {
        if (manifest[key] !== value) {
            throw new Error(`plugin.toml ${key} is ${JSON.stringify(manifest[key])}, expected ${JSON.stringify(value)}`);
        }
    }
    if (!manifest.description || manifest.description.length < 10) throw new Error("plugin.toml description is missing or too short");
    if (manifest.capabilities) throw new Error("timeline-minimap must stay capability-free (Timeline-only data)");

    const example = JSON.parse(readFileSync(join(root, "config/opencode.example.json"), "utf8"));
    if (!Array.isArray(example.plugins) || !example.plugins.includes("./plugins/timeline-minimap")) {
        throw new Error("config/opencode.example.json must register ./plugins/timeline-minimap");
    }

    for (const file of syntaxFiles) {
        const result = spawnSync(process.execPath, ["--check", join(root, file)], { encoding: "utf8" });
        if (result.status !== 0) throw new Error(`Syntax check failed for ${file}: ${result.stderr.trim()}`);
    }
    return { manifest, syntaxFiles };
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
