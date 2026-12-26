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
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const HEX_ROOT = resolve(SCRIPT_DIR, "..");
const REPO_ROOT = resolve(HEX_ROOT, "..");
export const DEFAULT_NODE = "node";
export const DEPLOY_LOCK_TIMEOUT_MS = 120000;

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
  // Use callbacks so `$&`, `$$` and similar sequences in paths stay literal.
  const withNode = text.replace(/^const NODE = .*;$/mu, () => nodeLine);
  const withHelper = withNode.replace(/^const HELPER = .*;$/mu, () => helperLine);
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

/**
 * Parse CLI flags. Reject a flag-looking token as an option value so a missing
 * path cannot silently disable --dry-run or send a deploy to an unintended path.
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const options = { configDir: defaultHexConfigDir(), node: DEFAULT_NODE, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--config-dir" || arg === "--node") {
      const value = argv[++index];
      if (!value || value.startsWith("--") || value === "-h") throw new Error(`${arg} needs a value`);
      if (arg === "--config-dir") options.configDir = resolve(value);
      else options.node = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

/** Install production dependencies in the staged helper before publishing it. */
function runPnpmInstall(stageDir) {
  const result = spawnSync("pnpm", ["install", "--prod", "--frozen-lockfile", "--ignore-scripts"], {
    cwd: stageDir,
    encoding: "utf8",
    shell: process.platform === "win32",
    timeout: 120000,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = [result.stderr, result.stdout].filter(Boolean).join("\n").trim().split(/\r?\n/u).slice(-8).join("\n");
    throw new Error(`pnpm install failed in staged helper${detail ? `:\n${detail}` : ""}`);
  }
}

/** Verify the staged helper can load its dependencies and run under the configured Node executable. */
function verifyInstalledDeps(stageDir, node) {
  const webUrl = pathToFileURL(join(stageDir, "inputs", "web.mjs")).href;
  const convertUrl = pathToFileURL(join(stageDir, "inputs", "convert.mjs")).href;
  const script = "const web = await import(process.argv[1]); const convert = await import(process.argv[2]); if (typeof web.isPublicAddress !== 'function' || typeof convert.htmlToMarkdown !== 'function') process.exit(1);";
  const deps = spawnSync(node, ["--input-type=module", "--eval", script, webUrl, convertUrl], {
    cwd: stageDir,
    encoding: "utf8",
    timeout: 30000,
  });
  if (deps.error) throw deps.error;
  if (deps.status !== 0) throw new Error(`Staged dependency verification failed with ${node}: ${(deps.stderr || deps.stdout || "").trim()}`);
  const bridge = spawnSync(node, [join(stageDir, "bridge.mjs")], {
    input: JSON.stringify({ text: "Ну-ка, команда", context: { source: "dictation", application: "notepad" } }),
    encoding: "utf8",
    timeout: 15000,
  });
  if (bridge.error) throw bridge.error;
  if (bridge.status !== 0 || !bridge.stdout.includes("Команды")) {
    throw new Error(`Staged bridge smoke failed with ${node}: ${(bridge.stderr || bridge.stdout || "").trim()}`);
  }
}

function timestamp() {
  return new Date().toISOString().replace(/[-:]/gu, "").replace(/\..*$/u, "").replace("T", "-");
}

/**
 * Serialize publication of helper and launcher files under a config-dir lock.
 * The lock is deliberately never removed by another deploy: age alone cannot
 * distinguish a dead owner from a suspended live one. A timeout fails closed.
 */
async function acquireDeployLock(configDir, { timeoutMs = DEPLOY_LOCK_TIMEOUT_MS } = {}) {
  const lockDir = join(configDir, ".nuka-deploy.lock");
  const deadline = Date.now() + timeoutMs;
  while (Date.now() <= deadline) {
    try {
      await mkdir(lockDir);
      return async () => { await rm(lockDir, { recursive: true, force: true }); };
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
  }
  throw new Error(`Timed out waiting for another deploy to finish (lock: ${lockDir}); remove it manually only after confirming no deploy is running`);
}

/**
 * Stage, install, verify, then publish a versioned helper and atomically switch
 * the launcher to it. Existing helper directories stay available to loaded
 * launchers and in-flight calls.
 * @param {{ configDir?: string, node?: string, dryRun?: boolean, runInstall?: (stageDir: string) => unknown, verifyDeps?: (stageDir: string, node: string) => unknown, renameDir?: typeof rename, removePath?: typeof rm, lockTimeoutMs?: number }} [options]
 */
export async function deploy({
  configDir = defaultHexConfigDir(),
  node = DEFAULT_NODE,
  dryRun = false,
  runInstall = runPnpmInstall,
  verifyDeps = verifyInstalledDeps,
  renameDir = rename,
  removePath = rm,
  lockTimeoutMs = DEPLOY_LOCK_TIMEOUT_MS,
} = {}) {
  const sourceLauncher = join(HEX_ROOT, "hex.config.js");
  const sourceHelper = join(REPO_ROOT, "nuka", "app", "nuka");
  const sourcePackage = join(REPO_ROOT, "nuka", "package.json");
  const sourceLock = join(REPO_ROOT, "nuka", "pnpm-lock.yaml");
  const targetLauncher = join(configDir, "hex.config.js");
  const targetHelper = join(configDir, `nuka-${timestamp()}-${randomUUID().slice(0, 8)}`);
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
  const stageDir = await mkdtemp(join(configDir, ".nuka-stage-"));
  const stageId = basename(stageDir).replace(/^\./u, "");
  const stageLauncher = join(configDir, `.${stageId}.hex.config.js.stage`);
  const stamp = timestamp();
  let helperPublished = false;
  let releaseLock = null;
  try {
    for (const file of files) {
      const source = join(sourceHelper, file);
      const target = join(stageDir, file);
      await mkdir(dirname(target), { recursive: true });
      await copyFile(source, target);
      if (await sha256(source) !== await sha256(target)) throw new Error(`Hash mismatch after copying ${file}`);
    }
    for (const [source, name] of [[sourcePackage, "package.json"], [sourceLock, "pnpm-lock.yaml"]]) {
      const target = join(stageDir, name);
      await copyFile(source, target);
      if (await sha256(source) !== await sha256(target)) throw new Error(`Hash mismatch after copying ${name}`);
    }
    await runInstall(stageDir);
    await verifyDeps(stageDir, node);
    await writeFile(stageLauncher, launcherText, "utf8");
    releaseLock = await acquireDeployLock(configDir, { timeoutMs: lockTimeoutMs });
    if (existsSync(targetLauncher)) {
      const backup = `${targetLauncher}.bak-nuka-${stamp}-${stageId}`;
      await copyFile(targetLauncher, backup);
      console.log(`Backup launcher: ${backup}`);
    }
    await renameDir(stageDir, targetHelper);
    helperPublished = true;
    try {
      await renameDir(stageLauncher, targetLauncher);
    } catch (error) {
      try {
        await removePath(targetHelper, { recursive: true, force: true });
      } catch (cleanupError) {
        console.warn(`Warning: could not remove unpublished helper ${targetHelper}: ${cleanupError.message}`);
      }
      helperPublished = false;
      throw error;
    }
    console.log(`Deployed launcher and ${files.length} helper files with dependencies; SHA-256 verified.`);
    console.log(`Previous helper directories were left in place for loaded launchers: ${configDir}`);
    console.log("Next: restore Hex settings with hex/scripts/restore-hex-settings.mjs, then run `hex commands check`.");
    return { files: files.length, targetLauncher, targetHelper };
  } finally {
    try {
      if (!helperPublished) {
        try {
          await removePath(stageDir, { recursive: true, force: true });
        } catch (error) {
          console.warn(`Warning: could not clean staged helper ${stageDir}: ${error.message}`);
        }
      }
      try {
        await removePath(stageLauncher, { force: true });
      } catch (error) {
        console.warn(`Warning: could not clean staged launcher ${stageLauncher}: ${error.message}`);
      }
    } finally {
      if (releaseLock) await releaseLock();
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node hex/scripts/deploy-hex.mjs [--config-dir <dir>] [--node <node.exe>] [--dry-run]");
    return;
  }
  await deploy(options);
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`deploy-hex: ${error.message}`);
    process.exitCode = 1;
  });
}
