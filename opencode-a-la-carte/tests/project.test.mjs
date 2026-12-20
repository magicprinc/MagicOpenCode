import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkProject, readManifest, readPackage } from "../scripts/check.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("project check accepts the manifest, package metadata, README install docs and syntax", () => {
    const result = checkProject();
    assert.equal(result.manifest.id, "opencode-a-la-carte");
    assert.equal(result.manifest.contract, "1.22");
    assert.equal(result.packageJson.name, "opencode-a-la-carte");
    assert.equal(result.packageJson.exports["./gui-experimental"], "./gui/plugin.toml");
    assert.deepEqual(result.manifest.capabilities, ["process"]);
});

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

test("manual install config example and publishing checklist are present and consistent", () => {
    const example = JSON.parse(readFileSync(join(root, "config/opencode.example.json"), "utf8"));
    assert.deepEqual(example.plugins, ["opencode-a-la-carte"]);
    const publishing = readFileSync(join(root, "docs/PUBLISHING.md"), "utf8");
    assert.match(publishing, /npm publish --access public/);
    assert.match(publishing, /npm pack --dry-run/);
    assert.match(publishing, /opencode plugin add opencode-a-la-carte/);
    assert.match(publishing, /dist\/opencode-a-la-carte-1\.0\.0\.zip/);
});
