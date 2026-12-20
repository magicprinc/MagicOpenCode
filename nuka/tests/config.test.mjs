import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { renderHexConfig } from "../scripts/deploy-hex.mjs";
import { SECRET_KEY_PATTERN, validateTemplate } from "../scripts/restore-hex-settings.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const nukaRoot = join(testDir, "..");
const hexTemplatePath = join(nukaRoot, "config", "hex", "settings.template.json");
const opencodeTemplatePath = join(nukaRoot, "config", "opencode", "opencode.template.json");
const deployScript = join(nukaRoot, "scripts", "deploy-hex.mjs");
const restoreScript = join(nukaRoot, "scripts", "restore-hex-settings.mjs");

function secretKeyPaths(value, path = "template", hits = []) {
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index++) secretKeyPaths(value[index], `${path}[${index}]`, hits);
  } else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      if (SECRET_KEY_PATTERN.test(key)) hits.push(`${path}.${key}`);
      secretKeyPaths(child, `${path}.${key}`, hits);
    }
  }
  return hits;
}

test("Hex settings template is valid, contains the full replacement set and no secret-like keys", async () => {
  const template = JSON.parse(await readFile(hexTemplatePath, "utf8"));
  assert.deepEqual(validateTemplate(template), { ruleCount: 124, transformations: ["nuka-voice"] });
  assert.deepEqual(secretKeyPaths(template), []);
  assert.equal(template["labs.voice_prompt"], false);
  assert.equal(template["labs.dictation_style_choice"], "verbatim");
  assert.equal(template.dictation_hotkey.keys[0].modifier, "shift");
  assert.equal(template.dictation_hotkey.keys[0].side, "right");
  assert.equal(template.raw_dictation_hotkey.keys.at(-1).label, "Num 1");
  const mode = template["dictation_processing.default_mode"];
  assert.equal(mode.name, "Global");
  assert.deepEqual(mode.transformations, ["nuka-voice"]);
  assert.equal(mode.post_processing.enabled, false);
  assert.equal(mode.replacements.length, 124);
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "линкиден" && rule.output === "LinkedIn"));
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "юникод" && rule.output === "Unicode"));
  for (const phrase of ["Нука", "Nuka", "Nuca"]) {
    assert.ok(mode.replacements.some(rule => rule.matched_phrase === phrase && rule.output === "Ну-ка"), phrase);
  }
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "Ишью" && rule.output === "issue"));
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "опен код" && rule.output === "OpenCode"));
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "Апдейт" && rule.output === "update"));
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "JetHub" && rule.output === "GitHub"));
  assert.ok(mode.replacements.some(rule => rule.matched_phrase === "Jit" && rule.output === "git"));
  assert.equal("transcription.model" in template, false);
  assert.equal(JSON.stringify(template).includes("jevApiKey"), false);

  const invalidCases = [
    [draft => { draft["labs.voice_prompt"] = true; }, /voice_prompt must be false/],
    [draft => { draft["labs.apiKey"] = "secret"; }, /secret-like key/],
    [draft => { draft["dictation_processing.default_mode"].replacements.push({ matched_phrase: "ЮНИКОД", output: "Unicode" }); }, /Duplicate replacement/],
    [draft => { draft["dictation_processing.default_mode"].transformations = ["other"]; }, /must include nuka-voice/],
    [draft => { draft["dictation_processing.default_mode"].post_processing.enabled = true; }, /post_processing.enabled must be false/],
    [draft => { delete draft.dictation_hotkey; }, /missing required setting/],
  ];
  for (const [mutate, expected] of invalidCases) {
    const draft = structuredClone(template);
    mutate(draft);
    assert.throws(() => validateTemplate(draft), expected);
  }
});

test("OpenCode template has DeepSeek reasoning variants and websearch without personal config or secrets", async () => {
  const template = JSON.parse(await readFile(opencodeTemplatePath, "utf8"));
  assert.deepEqual(secretKeyPaths(template), []);
  assert.deepEqual(template.providers.deepseek.models["deepseek-flash"].capabilities.reasoning.effort, ["none", "low", "high", "max"]);
  assert.equal(template.providers.deepseek.models["deepseek-flash"].capabilities.reasoning.supported, true);
  assert.equal(template.websearch.provider, "random");
  assert.equal(Object.keys(template.providers).join(","), "deepseek");
  assert.equal("mcp" in template, false);
  assert.equal("agents" in template, false);
  assert.equal("plugins" in template, false);
  assert.equal("permissions" in template, false);
});

test("deploy-hex renderHexConfig rewrites NODE and HELPER constants and rejects a broken template", async () => {
  const source = await readFile(join(nukaRoot, "app", "hex", "hex.config.js"), "utf8");
  const node = "D:\\tools\\node.exe";
  const helper = "E:\\clones\\nuka\\app\\nuka\\bridge.mjs";
  const rendered = renderHexConfig(source, { node, helper });
  assert.ok(rendered.includes(`const NODE = ${JSON.stringify(node)};`));
  assert.ok(rendered.includes(`const HELPER = ${JSON.stringify(helper)};`));
  assert.equal(rendered.includes("C:\\\\opt\\\\node\\\\MagicOpenCode"), false);
  assert.throws(() => renderHexConfig("no constants here", { node, helper }), /NODE and HELPER/);
});

test("deploy-hex and restore-hex-settings dry-runs and a temporary deploy work without touching the real Hex config", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-"));
  try {
    const target = join(temp, "hex-config");
    const dry = spawnSync(process.execPath, [deployScript, "--config-dir", target, "--dry-run"], { encoding: "utf8" });
    assert.equal(dry.status, 0, dry.stderr);
    assert.match(dry.stdout, /Dry run/);
    assert.equal(existsSync(target), false);

    await mkdir(join(target, "nuka"), { recursive: true });
    await writeFile(join(target, "nuka", "stale.mjs"), "// old flat layout file", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    const deployed = spawnSync(process.execPath, [deployScript, "--config-dir", target], { encoding: "utf8" });
    assert.equal(deployed.status, 0, deployed.stderr);
    assert.ok(existsSync(join(target, "nuka", "bridge.mjs")));
    assert.ok(existsSync(join(target, "nuka", "routing", "route.mjs")));
    assert.ok(existsSync(join(target, "nuka", "inputs", "html-worker.mjs")));
    assert.equal(existsSync(join(target, "nuka", "stale.mjs")), false);
    const launcher = await readFile(join(target, "hex.config.js"), "utf8");
    assert.ok(launcher.includes(`const HELPER = ${JSON.stringify(join(target, "nuka", "bridge.mjs"))};`));
    const entries = await readdir(target);
    assert.ok(entries.some(name => name.startsWith("hex.config.js.bak-nuka-")));
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const restore = spawnSync(process.execPath, [restoreScript, "--dry-run"], { encoding: "utf8" });
  assert.equal(restore.status, 0, restore.stderr);
  assert.match(restore.stdout, /Rules: 124; transformations: nuka-voice; voice_prompt: off/);
  assert.match(restore.stdout, /Dry run: validation passed/);
});
