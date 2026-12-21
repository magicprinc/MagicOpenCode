/**
 * Project-level tests for opencode-a-la-carte.
 *
 * WHAT THIS FILE IS
 * Automated checks for the repository as a whole: manifest, package metadata, README
 * installation instructions, example config and publishing checklist.
 *
 * WHY IT EXISTS
 * These files are easy to edit inconsistently (for example bumping the version in only
 * one place or deleting an install section from the README). Running these checks with
 * Node's built-in test runner catches that drift before publishing.
 *
 * HOW IT WORKS
 * The tests call helpers from scripts/check.mjs and read a few repository files directly.
 * No OpenCode app is needed; the only requirement is Node.js.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkProject, readManifest, readPackage } from "../scripts/check.mjs";

// Repository root, used to locate README.md, docs and config files reliably.
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// The main self-check must accept the current repository and report the expected
// identity, contract version, package export and the single allowed capability.
test("project check accepts the manifest, package metadata, README install docs and syntax", () => {
    const result = checkProject();
    assert.equal(result.manifest.id, "opencode-a-la-carte");
    assert.equal(result.manifest.contract, "1.22");
    assert.equal(result.packageJson.name, "opencode-a-la-carte");
    assert.equal(result.packageJson.exports["./gui-experimental"], "./gui/plugin.toml");
    assert.deepEqual(result.manifest.capabilities, ["process", "terminal", "embeds"]);
});

// Users must be able to find the plugin tagline and every supported installation path:
// package install, manual Windows/macOS/Linux copies, local config entry and development
// loading with --plugin-dir. "capabilities" is required so the process permission stays
// documented. Each pattern below checks one of those promises in README.md.
test("README keeps the project tagline and documents every installation path", () => {
    const readme = readFileSync(join(root, "README.md"), "utf8");
    assert.match(readme, /Add the actions you want to OpenCode's menus\./);
    assert.match(readme, /opencode plugin add opencode-a-la-carte/);
    assert.match(readme, /Manual install/);
    assert.match(readme, /%USERPROFILE%\\\.config\\opencode\\plugins\\opencode-a-la-carte/);
    assert.match(readme, /~\/\.config\/opencode\/plugins\/opencode-a-la-carte/);
    assert.match(readme, /\.\/plugins\/opencode-a-la-carte/);
    assert.match(readme, /--plugin-dir/);
    assert.match(readme, /## Uninstall/);
    assert.match(readme, /capabilities/);
});

// The version and licence must be identical in gui/plugin.toml and package.json; the
// manifest's entry/app filenames and the published file list must also stay aligned.
test("manifest and package share the same version and metadata", () => {
    const manifest = readManifest();
    const pkg = readPackage();
    assert.equal(manifest.version, pkg.version);
    assert.equal(manifest.name, "opencode-a-la-carte");
    assert.equal(manifest.entry, "init.js");
    assert.equal(manifest.app, "app.js");
    assert.equal(pkg.license, "MIT");
    assert.equal(manifest.license, "MIT");
    assert.ok(pkg.files.includes("gui"));
    assert.ok(pkg.files.includes("README.md"));
    assert.ok(pkg.files.includes("LICENSE"));
    assert.equal(pkg.repository.directory, "opencode-a-la-carte");
});

// The configuration example must use OpenCode's object form with a real utilities map.
// Its four entries are the defaults, editable/removable, and the shipping docs must keep
// the commands, capabilities and built ZIP path consistent.
test("configured utilities example and publishing checklist are present and consistent", () => {
    const example = JSON.parse(readFileSync(join(root, "config/opencode.example.json"), "utf8"));
    assert.equal(example.plugins.length, 1);
    assert.equal(example.plugins[0].package, "opencode-a-la-carte");
    assert.deepEqual(example.plugins[0].options.utilities, {
        "💡 IntelliJ IDEA": "idea",
        "🤖 Code": "code",
        "🔀 Rebased": "rebased",
        "🖥️ Windows Terminal": "wt",
    });
    const manifest = readManifest();
    assert.deepEqual(manifest.capabilities, ["process", "terminal", "embeds"]);
    const publishing = readFileSync(join(root, "docs/PUBLISHING.md"), "utf8");
    assert.match(publishing, /pnpm publish --access public/);
    assert.match(publishing, /pnpm pack --dry-run/);
    assert.match(publishing, /opencode plugin add opencode-a-la-carte/);
    assert.match(publishing, /dist\/opencode-a-la-carte-1\.0\.0\.zip/);
});

// The ZIP builder must include shared.js: omitting it would leave the installed plugin unable
// to load even though the source checkout and package look complete.
test("deterministic ZIP stores a UTF-8 entry name and compressed content", async () => {
    const { createZip } = await import("../scripts/zip.mjs");
    const zip = createZip([{ name: "opencode-a-la-carte/shared.js", data: Buffer.from("module.exports = {};\n") }]);
    assert.equal(zip.subarray(0, 4).toString("hex"), "504b0304");
    assert.ok(zip.includes(Buffer.from("opencode-a-la-carte/shared.js")));
    assert.equal(zip.includes(Buffer.from("opencode-a-la-carte/init.js")), false);
});
