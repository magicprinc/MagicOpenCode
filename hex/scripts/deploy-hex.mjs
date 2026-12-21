#!/usr/bin/env node
// Deploy Nuka's Hex launcher and helper modules from this repository into a
// Hex personal-config directory (default: %USERPROFILE%\.config\hex).
//
// Why this exists: Hex only loads hex.config.js from its config directory, but
// that launcher can start a helper located anywhere. Copying through this
// script gives a reproducible installation on a fresh machine, rewrites the
// machine-specific NODE/HELPER constants, backs up the existing launcher and
// verifies SHA-256 hashes of every copied module.
//
// Usage:
//   node hex/scripts/deploy-hex.mjs [--config-dir <dir>] [--node <node.exe>] [--dry-run]
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const HEX_ROOT = resolve(SCRIPT_DIR, "..");
const REPO_ROOT = resolve(HEX_ROOT, "..");
export const DEFAULT_NODE = "C:\\Program Files\\nodejs\\node.exe";

/** @returns {string} Default Hex personal-config directory for the current user. */
export function defaultHexConfigDir() {
  return join(homedir(), ".config", "hex");
}

/**
 * Rewrite the NODE and HELPER constants in the launcher template for a target
 * machine. Throws when the template no longer contains those top-level lines.
 * @param {string} source
 * @param {{ node: string, helper: string }} paths
 * @returns {string}
 */
export function renderHexConfig(source, { node, helper }) {
  const nodeLine = `const NODE = ${JSON.stringify(node)};`;
  const helperLine = `const HELPER = ${JSON.stringify(helper)};`;
  const text = String(source);
  const withNode = text.replace(/^const NODE = .*;$/mu, nodeLine);
  const withHelper = withNode.replace(/^const HELPER = .*;$/mu, helperLine);
  if (!withNode.includes(nodeLine) || !withHelper.includes(helperLine)) {
    throw new Error("Hex launcher template must contain top-level NODE and HELPER constants");
  }
  return withHelper;
}

/** @param {string} file */
async function sha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

/** @param {string} directory @param {string} [base] @returns {Promise<string[]>} */
async function listFiles(directory, base = directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const full = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await listFiles(full, base));
    else if (entry.isFile()) files.push(relative(base, full));
  }
  return files;
}

/** @param {string} argv */
function parseArgs(argv) {
  const options = { configDir: defaultHexConfigDir(), node: DEFAULT_NODE, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--config-dir" || arg === "--node") {
      const value = argv[++index];
      if (!value) throw new Error(`${arg} needs a value`);
      if (arg === "--config-dir") options.configDir = resolve(value);
      else options.node = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

/** @param {string} configDir @param {string} node @param {boolean} dryRun */
async function deploy(configDir, node, dryRun) {
  const sourceLauncher = join(HEX_ROOT, "hex.config.js");
  const sourceHelper = join(REPO_ROOT, "nuka", "app", "nuka");
  const targetLauncher = join(configDir, "hex.config.js");
  const targetHelper = join(configDir, "nuka");
  const helperEntry = join(targetHelper, "bridge.mjs");
  const launcherText = renderHexConfig(await readFile(sourceLauncher, "utf8"), { node, helper: helperEntry });
  const files = await listFiles(sourceHelper);
  if (files.length === 0) throw new Error("No helper modules found under app/nuka");
  console.log(`Hex config dir: ${configDir}`);
  console.log(`Launcher:       ${targetLauncher}`);
  console.log(`Helper:         ${targetHelper} (${files.length} files)`);
  console.log(`Node:           ${node}`);
  if (dryRun) {
    console.log("Dry run: no files were changed.");
    return { files: files.length, targetLauncher, targetHelper };
  }
  await mkdir(configDir, { recursive: true });
  if (existsSync(targetLauncher)) {
    const stamp = new Date().toISOString().replace(/[-:]/gu, "").replace(/\..*$/u, "").replace("T", "-");
    const backup = `${targetLauncher}.bak-nuka-${stamp}`;
    await copyFile(targetLauncher, backup);
    console.log(`Backup launcher: ${backup}`);
  }
  // Remove stale files (for example modules left over from an older flat layout)
  // before copying the current helper tree.
  await rm(targetHelper, { recursive: true, force: true });
  for (const file of files) {
    const source = join(sourceHelper, file);
    const target = join(targetHelper, file);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(source, target);
    if (await sha256(source) !== await sha256(target)) throw new Error(`Hash mismatch after copying ${file}`);
  }
  await writeFile(targetLauncher, launcherText, "utf8");
  console.log(`Deployed launcher and ${files.length} helper files; SHA-256 verified.`);
  console.log("Next: restore Hex settings with hex/scripts/restore-hex-settings.mjs, then run `hex commands check`.");
  return { files: files.length, targetLauncher, targetHelper };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node hex/scripts/deploy-hex.mjs [--config-dir <dir>] [--node <node.exe>] [--dry-run]");
    return;
  }
  await deploy(options.configDir, options.node, options.dryRun);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`deploy-hex: ${error.message}`);
    process.exitCode = 1;
  });
}
