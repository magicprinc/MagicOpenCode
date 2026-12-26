#!/usr/bin/env node
// Restore the Nuka-related Hex settings from hex/settings.template.json:
// the 124 global replacements, the active nuka-voice transformation, disabled
// built-in voice prompt, dictation style/flags and the Right Shift / Ctrl+Num 1
// hotkeys. Other personal Hex settings, API tokens and the chosen local ASR model
// are intentionally left untouched.
//
// The script validates the template, always backs up settings.json before
// writing, applies the subset through the official `hex settings apply` command
// and reads the result back to verify replacements and transformations.
//
// Usage:
//   node hex/scripts/restore-hex-settings.mjs [--template <file>] [--settings-file <file>] [--hex-bin <hex.com>] [--dry-run]
import { spawnSync } from "node:child_process";
import { constants, existsSync } from "node:fs";
import { copyFile, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const HEX_ROOT = resolve(SCRIPT_DIR, "..");
export const SECRET_KEY_PATTERN = /(token|secret|password|passwd|api[_-]?key|authorization|bearer|cookie)/iu;
export const REQUIRED_KEYS = Object.freeze([
  "dictation_processing.default_mode",
  "labs.voice_prompt",
  "labs.dictation_style",
  "labs.dictation_style_choice",
  "labs.spoken_formatting",
  "labs.spoken_symbols",
  "dictation_hotkey",
  "raw_dictation_hotkey",
]);

/** @param {unknown} value @param {string} path */
function assertNoSecretKeys(value, path = "template") {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) assertNoSecretKeys(value[index], `${path}[${index}]`);
    return;
  }
  if (!value || typeof value !== "object") return;
  for (const [key, child] of Object.entries(value)) {
    if (SECRET_KEY_PATTERN.test(key)) throw new Error(`Template contains a secret-like key: ${path}.${key}`);
    assertNoSecretKeys(child, `${path}.${key}`);
  }
}

/**
 * Validate a sanitized settings template before it can touch a live Hex config.
 * @param {unknown} template
 * @returns {{ ruleCount: number, transformations: string[] }}
 */
export function validateTemplate(template) {
  if (!template || typeof template !== "object" || Array.isArray(template)) {
    throw new Error("Settings template must be a JSON object");
  }
  const record = /** @type {Record<string, any>} */ (template);
  assertNoSecretKeys(record);
  for (const key of REQUIRED_KEYS) {
    if (!(key in record)) throw new Error(`Template is missing required setting: ${key}`);
  }
  if (record["labs.voice_prompt"] !== false) throw new Error("labs.voice_prompt must be false so Hex does not intercept Ну-ка");
  const mode = record["dictation_processing.default_mode"];
  if (!mode || typeof mode !== "object" || Array.isArray(mode)) throw new Error("default_mode must be an object");
  if (mode.name !== "Global") throw new Error("default_mode.name must be Global");
  if (!Array.isArray(mode.transformations) || !mode.transformations.includes("nuka-voice")) {
    throw new Error("default_mode.transformations must include nuka-voice");
  }
  if (!Array.isArray(mode.replacements) || mode.replacements.length === 0) {
    throw new Error("default_mode.replacements must be a non-empty array");
  }
  const seen = new Set();
  for (const rule of mode.replacements) {
    if (!rule || typeof rule.matched_phrase !== "string" || !rule.matched_phrase || typeof rule.output !== "string") {
      throw new Error("Every replacement needs non-empty string matched_phrase and string output");
    }
    const key = rule.matched_phrase.toLowerCase();
    if (seen.has(key)) throw new Error(`Duplicate replacement phrase: ${rule.matched_phrase}`);
    seen.add(key);
  }
  if (mode.post_processing?.enabled !== false) {
    throw new Error("default_mode.post_processing.enabled must be false");
  }
  return { ruleCount: mode.replacements.length, transformations: [...mode.transformations] };
}

/**
 * Parse CLI flags and resolve the single live settings target. Reject
 * flag-looking option values so a missing path cannot disable --dry-run.
 * The backup and Hex settings apply always share the same computed target.
 * @param {string[]} argv
 */
function parseArgs(argv) {
  const appData = process.env.APPDATA;
  const hexDir = appData ? join(appData, "hex") : join(homedir(), ".config", "hex");
  const defaultHexBin = appData && existsSync(join(appData, "hex", "bin", "hex.com")) ? join(appData, "hex", "bin", "hex.com") : "hex";
  const options = {
    template: join(HEX_ROOT, "settings.template.json"),
    settingsFile: join(hexDir, "settings.json"),
    hexBin: defaultHexBin,
    dryRun: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === "--dry-run") options.dryRun = true;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--template" || arg === "--hex-bin") {
      const value = argv[++index];
      if (!value || value.startsWith("--") || value === "-h") throw new Error(`${arg} needs a value`);
      if (arg === "--template") options.template = resolve(value);
      else options.hexBin = value;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return options;
}

/** @param {string} command @param {string[]} args @param {string} [input] */
function runHex(command, args, input) {
  const result = spawnSync(command, args, {
    input,
    encoding: "utf8",
    timeout: 30000,
    windowsHide: true,
  });
  if (result.error) throw new Error(`Could not run Hex CLI: ${result.error.message}`);
  if (result.status !== 0) {
    const details = (result.stdout || result.stderr || "").trim().slice(0, 500);
    throw new Error(`Hex CLI failed (${args.join(" ")}): ${details}`);
  }
  return result.stdout;
}

/**
 * Back up the exact settings file that Hex CLI will modify, before applying.
 * Missing files are skipped. Each backup is created exclusively and retries
 * with a new suffix on collision, so two same-stamp restores cannot overwrite
 * each other's snapshot.
 * @param {string} settingsFile
 * @param {Date} [now]
 */
export async function backupSettings(settingsFile, now = new Date()) {
  if (!existsSync(settingsFile)) return null;
  const stamp = now.toISOString().replace(/[-:]/gu, "").replace(/\..*$/u, "").replace("T", "-");
  const base = `${settingsFile}.bak-nuka-restore-${stamp}`;
  for (let suffix = 0; ; suffix++) {
    const backup = suffix === 0 ? base : `${base}-${suffix}`;
    try {
      await copyFile(settingsFile, backup, constants.COPYFILE_EXCL);
      return backup;
    } catch (error) {
      if (error?.code === "EEXIST") continue;
      throw error;
    }
  }
}

/**
 * Read the active default mode back through the same Hex CLI used for apply,
 * so the restore verifies the live result rather than only the backup file.
 * @param {string} hexBin
 * @param {typeof runHex} [runHexCommand]
 */
function readLiveMode(hexBin, runHexCommand = runHex) {
  const parsed = JSON.parse(runHexCommand(hexBin, ["settings", "get", "dictation_processing.default_mode", "--json"]));
  const entry = parsed?.settings?.[0];
  if (entry?.key !== "dictation_processing.default_mode" || !entry.value) {
    throw new Error("Unexpected Hex settings get reply");
  }
  return entry.value;
}

/**
 * Validate the template, back up the target settings file, apply the template
 * through Hex CLI, and verify the readback. Dependencies are injectable so
 * concurrent same-stamp restores can be tested against a fake CLI without
 * touching the real Hex settings.
 * @param {{ template: unknown, settingsFile: string, hexBin: string, now?: Date, runHexCommand?: typeof runHex, log?: (message: string) => void }} options
 */
export async function restoreHexSettings({
  template,
  settingsFile,
  hexBin,
  now = new Date(),
  runHexCommand = runHex,
  log = console.log,
}) {
  validateTemplate(template);
  const backup = await backupSettings(settingsFile, now);
  if (backup) log(`Backup: ${backup}`);
  const reply = JSON.parse(runHexCommand(hexBin, ["settings", "apply", "-", "--json"], JSON.stringify(template)));
  if (reply.status !== "done") throw new Error(`Hex settings apply did not finish: ${JSON.stringify(reply).slice(0, 300)}`);
  const live = readLiveMode(hexBin, runHexCommand);
  const expected = template["dictation_processing.default_mode"];
  if (live.name !== expected.name ||
      JSON.stringify(live.transformations) !== JSON.stringify(expected.transformations) ||
      live.replacements.length !== expected.replacements.length ||
      JSON.stringify(live.replacements) !== JSON.stringify(expected.replacements)) {
    throw new Error("Readback mismatch after applying the template; backup is preserved");
  }
  log(`Restored and verified: ${live.replacements.length} replacements, transformations: ${live.transformations.join(", ")}.`);
  return { backup, live };
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: node hex/scripts/restore-hex-settings.mjs [--template <file>] [--hex-bin <hex.com>] [--dry-run]");
    return;
  }
  const template = JSON.parse(await readFile(options.template, "utf8"));
  const summary = validateTemplate(template);
  console.log(`Template: ${options.template}`);
  console.log(`Rules: ${summary.ruleCount}; transformations: ${summary.transformations.join(", ")}; voice_prompt: off`);
  if (options.dryRun) {
    console.log("Dry run: validation passed; no settings were changed.");
    return;
  }
  await restoreHexSettings({
    template,
    settingsFile: options.settingsFile,
    hexBin: options.hexBin,
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(error => {
    console.error(`restore-hex-settings: ${error.message}`);
    process.exitCode = 1;
  });
}
