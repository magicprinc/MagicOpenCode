import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { checkProject, readManifest } from "../scripts/check.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

test("manifest is valid and declares the expected plugin entry", () => {
    const manifest = readManifest();
    assert.equal(manifest.id, "sidebar-settings");
    assert.equal(manifest.name, "Sidebar Settings");
    assert.equal(manifest.version, "1.0.0");
    assert.equal(manifest.contract, "1.0");
    assert.equal(manifest.entry, "init.js");
    assert.match(manifest.description, /Settings/);
});

test("example config registers the local plugin folder", () => {
    const example = JSON.parse(readFileSync(join(root, "config", "opencode.example.json"), "utf8"));
    assert.ok(Array.isArray(example.plugins));
    assert.ok(example.plugins.includes("./plugins/sidebar-settings"));
});

test("project checker validates manifest, example and all JavaScript syntax", () => {
    const result = checkProject();
    assert.equal(result.manifest.id, "sidebar-settings");
    assert.ok(result.files.includes("src/init.js"));
    assert.ok(result.syntaxFiles.includes("scripts/build.mjs"));
});
