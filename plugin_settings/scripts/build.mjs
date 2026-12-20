import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { createZip } from "./zip.mjs";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const pluginDir = join(dist, "sidebar-settings");

function clean() {
    rmSync(dist, { recursive: true, force: true });
}

function run(label, command, args, shell = false) {
    console.log(`\n[build] ${label}: ${command} ${args.join(" ")}`);
    const result = spawnSync(command, args, {
        cwd: root,
        stdio: "inherit",
        shell,
    });
    if (result.error) {
        throw result.error;
    }
    if (result.status !== 0) {
        throw new Error(`${label} failed with exit code ${result.status}`);
    }
}

function main() {
    if (process.argv.includes("--clean")) {
        clean();
        console.log("clean: removed dist/");
        return;
    }

    clean();
    run("check", process.execPath, [join(root, "scripts", "check.mjs")]);
    if (process.platform === "win32") {
        run("lint", process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm run lint"]);
    } else {
        run("lint", "npm", ["run", "lint"]);
    }
    run("test", process.execPath, ["--test", join(root, "tests", "plugin.test.mjs"), join(root, "tests", "project.test.mjs")]);

    mkdirSync(pluginDir, { recursive: true });
    for (const file of ["plugin.toml", "init.js"]) {
        cpSync(join(root, "src", file), join(pluginDir, file));
    }

    const entries = ["plugin.toml", "init.js"].map((file) => ({
        name: `sidebar-settings/${file}`,
        data: readFileSync(join(pluginDir, file)),
    }));
    writeFileSync(join(dist, "sidebar-settings.zip"), createZip(entries));
    console.log("\nbuild: OK — dist/sidebar-settings/ and dist/sidebar-settings.zip");
}

try {
    main();
} catch (error) {
    console.error(`\nbuild: FAILED — ${error.message}`);
    process.exitCode = 1;
}
