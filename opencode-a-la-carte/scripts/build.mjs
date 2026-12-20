import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createZip } from "./zip.mjs";
import { readPackage } from "./check.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const pluginFiles = ["plugin.toml", "init.js", "app.js"];

function clean() {
    rmSync(dist, { recursive: true, force: true });
}

function run(label, command, args) {
    console.log(`\n[build] ${label}: ${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, { cwd: root, stdio: "inherit" });
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error(`${label} failed with exit code ${result.status}`);
}

function main() {
    if (process.argv.includes("--clean")) {
        clean();
        console.log("clean: removed dist/");
        return;
    }

    const pkg = readPackage();
    clean();
    run("check", process.execPath, [join(root, "scripts", "check.mjs")]);
    run("lint", process.execPath, [join(root, "scripts", "lint.mjs")]);
    run("test", process.execPath, [
        "--test",
        join(root, "tests", "plugin.test.mjs"),
        join(root, "tests", "project.test.mjs"),
    ]);

    const folder = join(dist, "opencode-a-la-carte");
    mkdirSync(folder, { recursive: true });
    for (const file of pluginFiles) cpSync(join(root, "gui", file), join(folder, file));
    cpSync(join(root, "plugin.schema.json"), join(dist, "plugin.schema.json"));

    const entries = pluginFiles.map((file) => ({
        name: `opencode-a-la-carte/${file}`,
        data: readFileSync(join(folder, file)),
    }));
    const zipName = `opencode-a-la-carte-${pkg.version}.zip`;
    writeFileSync(join(dist, zipName), createZip(entries));
    console.log(`\nbuild: OK — dist/opencode-a-la-carte/ and dist/${zipName}`);
}

try {
    main();
} catch (error) {
    console.error(`\nbuild: FAILED — ${error.message}`);
    process.exitCode = 1;
}
