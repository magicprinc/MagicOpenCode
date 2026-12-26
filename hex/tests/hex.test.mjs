import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import { deploy, renderHexConfig } from "../scripts/deploy-hex.mjs";
import { SECRET_KEY_PATTERN, validateTemplate, restoreHexSettings } from "../scripts/restore-hex-settings.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const hexRoot = join(testDir, "..");
const hexTemplatePath = join(hexRoot, "settings.template.json");
const launcherPath = join(hexRoot, "hex.config.js");
const deployScript = join(hexRoot, "scripts", "deploy-hex.mjs");
const restoreScript = join(hexRoot, "scripts", "restore-hex-settings.mjs");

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

test("concurrent same-stamp restores keep distinct backup snapshots through a fake CLI", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-restore-race-"));
  try {
    const template = JSON.parse(await readFile(hexTemplatePath, "utf8"));
    const settingsFile = join(temp, "settings.json");
    const initial = JSON.stringify({ personal: "keep me" });
    await writeFile(settingsFile, initial, "utf8");
    let applied = null;
    const runHexCommand = (_command, args, input) => {
      assert.equal(args[0], "settings");
      if (args[1] === "apply") {
        applied = JSON.parse(input);
        return JSON.stringify({ status: "done" });
      }
      if (args[1] === "get") {
        return JSON.stringify({
          settings: [{ key: "dictation_processing.default_mode", value: applied["dictation_processing.default_mode"] }],
        });
      }
      throw new Error(`Unexpected Hex CLI args: ${args.join(" ")}`);
    };
    const now = new Date("2026-12-26T12:00:00.000Z");
    const [first, second] = await Promise.all([
      restoreHexSettings({ template, settingsFile, hexBin: "fake-hex", now, runHexCommand, log: () => {} }),
      restoreHexSettings({ template, settingsFile, hexBin: "fake-hex", now, runHexCommand, log: () => {} }),
    ]);
    assert.ok(first.backup && second.backup);
    assert.notEqual(first.backup, second.backup);
    const backups = (await readdir(temp)).filter(name => name.startsWith("settings.json.bak-nuka-restore-"));
    assert.equal(backups.length, 2);
    const snapshots = await Promise.all(backups.map(name => readFile(join(temp, name), "utf8")));
    assert.deepEqual(snapshots, [initial, initial]);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy CLI rejects a missing option value before any filesystem writes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "nuka-deploy-args-"));
  try {
    const result = spawnSync(process.execPath, [deployScript, "--config-dir", "--dry-run"], { cwd: dir, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /needs a value/);
    assert.equal(existsSync(join(dir, "--dry-run")), false);
    assert.equal(existsSync(join(dir, "hex.config.js")), false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("restore CLI rejects flag-like values and the removed settings-file override", () => {
  const missing = spawnSync(process.execPath, [restoreScript, "--template", "--dry-run"], { encoding: "utf8" });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /needs a value/);
  const removed = spawnSync(process.execPath, [restoreScript, "--settings-file", "x", "--dry-run"], { encoding: "utf8" });
  assert.notEqual(removed.status, 0);
  assert.match(removed.stderr, /Unknown argument/);
});

test("deploy-hex renderHexConfig rewrites NODE and HELPER constants and rejects a broken template", async () => {
  const source = await readFile(launcherPath, "utf8");
  const node = "D:\\tools\\node.exe";
  const helper = "E:\\clones\\nuka\\app\\nuka\\bridge.mjs";
  const rendered = renderHexConfig(source, { node, helper });
  assert.ok(rendered.includes(`const NODE = ${JSON.stringify(node)};`));
  assert.ok(rendered.includes(`const HELPER = ${JSON.stringify(helper)};`));
  assert.equal(rendered.includes("C:\\\\opt\\\\node\\\\MagicOpenCode"), false);
  const literalNode = "D:\\$$\\$&\\node.exe";
  const literalHelper = "E:\\$&\\$$\\nuka\\bridge.mjs";
  const literal = renderHexConfig(source, { node: literalNode, helper: literalHelper });
  assert.ok(literal.includes(`const NODE = ${JSON.stringify(literalNode)};`));
  assert.ok(literal.includes(`const HELPER = ${JSON.stringify(literalHelper)};`));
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
    const launcher = await readFile(join(target, "hex.config.js"), "utf8");
    const helperMatch = /^const HELPER = (".*");$/mu.exec(launcher);
    assert.ok(helperMatch);
    const helperEntry = JSON.parse(helperMatch[1]);
    const helperDir = dirname(helperEntry);
    assert.ok(helperDir.startsWith(join(target, "nuka-")));
    assert.ok(existsSync(join(helperDir, "bridge.mjs")));
    assert.ok(existsSync(join(helperDir, "routing", "route.mjs")));
    assert.ok(existsSync(join(helperDir, "inputs", "html-worker.mjs")));
    assert.ok(existsSync(join(helperDir, "models.json")));
    assert.ok(existsSync(join(helperDir, "package.json")));
    assert.ok(existsSync(join(helperDir, "pnpm-lock.yaml")));
    assert.ok(existsSync(join(helperDir, "node_modules")));
    const copied = spawnSync(process.execPath, [join(helperDir, "bridge.mjs")], {
      input: JSON.stringify({ text: "Ну-ка, команда", context: { source: "dictation", application: "notepad" } }),
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: join(temp, "state") },
      timeout: 15000,
    });
    assert.equal(copied.status, 0, copied.stderr);
    assert.match(copied.stdout, /Команды/);
    const smoke = spawnSync(process.execPath, ["--input-type=module", "--eval", `
      import { pathToFileURL } from "node:url";
      const convert = await import(pathToFileURL(process.argv[1]).href);
      const web = await import(pathToFileURL(process.argv[2]).href);
      const markdown = convert.htmlToMarkdown("<article><p>Hello <strong>world</strong></p></article>");
      if (!markdown.includes("Hello") || !markdown.includes("**world**")) process.exit(2);
      if (!web.isPublicAddress("8.8.8.8") || web.isPublicAddress("127.0.0.1")) process.exit(3);
    `, join(helperDir, "inputs", "convert.mjs"), join(helperDir, "inputs", "web.mjs")], {
      encoding: "utf8",
      env: { ...process.env, XDG_STATE_HOME: join(temp, "state") },
      timeout: 15000,
    });
    assert.equal(smoke.status, 0, smoke.stderr || smoke.stdout);
    assert.equal(await readFile(join(target, "nuka", "stale.mjs"), "utf8"), "// old flat layout file");
    assert.equal(existsSync(join(helperDir, "stale.mjs")), false);
    assert.ok(launcher.includes('const NODE = "node";'));
    assert.ok(launcher.includes(`const HELPER = ${JSON.stringify(helperEntry)};`));
    const entries = await readdir(target);
    assert.ok(entries.some(name => name.startsWith("hex.config.js.bak-nuka-")));
    assert.equal(existsSync(join(target, ".nuka-deploy.lock")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }

  const restore = spawnSync(process.execPath, [restoreScript, "--dry-run"], { encoding: "utf8" });
  assert.equal(restore.status, 0, restore.stderr);
  assert.match(restore.stdout, /Rules: 124; transformations: nuka-voice; voice_prompt: off/);
  assert.match(restore.stdout, /Dry run: validation passed/);
});

test("deploy times out cleanly when another deploy holds the config lock", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-lock-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    const lock = join(target, ".nuka-deploy.lock");
    await mkdir(dirname(oldHelper), { recursive: true });
    await mkdir(lock);
    await writeFile(oldHelper, "// old helper", "utf8");
    await assert.rejects(
      deploy({ configDir: target, node: process.execPath, runInstall: async () => {}, verifyDeps: async () => {}, lockTimeoutMs: 50 }),
      /remove it manually only after confirming no deploy is running/,
    );
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(existsSync(lock), true);
    assert.equal((await readdir(target)).some(name => name.startsWith(".nuka-stage-")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy never removes an old lock automatically", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-old-lock-"));
  try {
    const target = join(temp, "hex-config");
    const lock = join(target, ".nuka-deploy.lock");
    await mkdir(target, { recursive: true });
    await mkdir(lock);
    const oldTime = new Date(Date.now() - 10 * 60 * 1000);
    await utimes(lock, oldTime, oldTime);
    await assert.rejects(
      deploy({ configDir: target, node: process.execPath, runInstall: async () => {}, verifyDeps: async () => {}, lockTimeoutMs: 50 }),
      /remove it manually only after confirming no deploy is running/,
    );
    assert.equal(existsSync(lock), true);
    assert.equal(existsSync(join(target, "hex.config.js")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy keeps the old helper runnable during helper cutover", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-cutover-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ text: 'OLD-OK' })));", "utf8");
    let oldOutput = null;
    const result = await deploy({
      configDir: target,
      node: process.execPath,
      runInstall: async () => {},
      verifyDeps: async () => {},
      renameDir: async (from, to) => {
        if (String(from).split(/[\\/]/u).pop().startsWith(".nuka-stage-")) {
          const probe = spawnSync(process.execPath, [oldHelper], { input: "{}", encoding: "utf8", timeout: 5000 });
          oldOutput = probe.status === 0 ? probe.stdout : probe.stderr;
        }
        await rename(from, to);
      },
    });
    assert.equal(oldOutput, JSON.stringify({ text: "OLD-OK" }));
    assert.ok(existsSync(join(result.targetHelper, "bridge.mjs")));
    assert.equal(await readFile(oldHelper, "utf8"), "process.stdin.resume(); process.stdin.on('end', () => process.stdout.write(JSON.stringify({ text: 'OLD-OK' })));");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy leaves the existing helper untouched when staged install fails", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-fail-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "// old helper", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    await assert.rejects(
      deploy({ configDir: target, node: process.execPath, runInstall: async () => { throw new Error("forced install failure"); } }),
      /forced install failure/,
    );
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(await readFile(join(target, "hex.config.js"), "utf8"), "// old launcher");
    assert.equal((await readdir(target)).some(name => name.startsWith(".nuka-stage-")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy rejects a missing configured node executable before touching the existing helper", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-node-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "// old helper", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    await assert.rejects(
      deploy({ configDir: target, node: join(temp, "missing-node.exe"), runInstall: async () => {} }),
      /ENOENT/,
    );
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(await readFile(join(target, "hex.config.js"), "utf8"), "// old launcher");
    assert.equal((await readdir(target)).some(name => name.startsWith(".nuka-stage-")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy restores the previous helper when moving the staged helper into place fails", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-rollback-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "// old helper", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    await assert.rejects(
      deploy({
        configDir: target,
        node: process.execPath,
        runInstall: async () => {},
        verifyDeps: async () => {},
        renameDir: async (from, to) => {
          if (String(from).split(/[\\/]/u).pop().startsWith(".nuka-stage-")) throw new Error("simulated publish move failure");
          await rename(from, to);
        },
      }),
      /simulated publish move failure/,
    );
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(await readFile(join(target, "hex.config.js"), "utf8"), "// old launcher");
    assert.equal((await readdir(target)).some(name => name.startsWith(".nuka-stage-")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy releases its lock even when staged cleanup fails", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-cleanup-lock-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    const lock = join(target, ".nuka-deploy.lock");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "// old helper", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    await assert.rejects(
      deploy({
        configDir: target,
        node: process.execPath,
        runInstall: async () => {},
        verifyDeps: async () => {},
        renameDir: async (from, to) => {
          if (String(from).split(/[\\/]/u).pop().startsWith(".nuka-stage-")) throw new Error("simulated publish move failure");
          await rename(from, to);
        },
        removePath: async (path, options) => {
          if (String(path).split(/[\\/]/u).pop().startsWith(".nuka-stage-")) throw new Error("simulated cleanup failure");
          await rm(path, options);
        },
      }),
      /simulated publish move failure/,
    );
    assert.equal(existsSync(lock), false);
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(await readFile(join(target, "hex.config.js"), "utf8"), "// old launcher");
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});

test("deploy restores the previous helper when launcher publication fails", async () => {
  const temp = await mkdtemp(join(tmpdir(), "nuka-deploy-launcher-rollback-"));
  try {
    const target = join(temp, "hex-config");
    const oldHelper = join(target, "nuka", "bridge.mjs");
    await mkdir(dirname(oldHelper), { recursive: true });
    await writeFile(oldHelper, "// old helper", "utf8");
    await writeFile(join(target, "hex.config.js"), "// old launcher", "utf8");
    await assert.rejects(
      deploy({
        configDir: target,
        node: process.execPath,
        runInstall: async () => {},
        verifyDeps: async () => {},
        renameDir: async (from, to) => {
          if (String(from).includes(".hex.config.js.stage")) throw new Error("simulated launcher publish failure");
          await rename(from, to);
        },
      }),
      /simulated launcher publish failure/,
    );
    assert.equal(await readFile(oldHelper, "utf8"), "// old helper");
    assert.equal(await readFile(join(target, "hex.config.js"), "utf8"), "// old launcher");
    assert.equal((await readdir(target)).some(name => name.startsWith(".nuka-stage-") || name.includes(".hex.config.js.stage")), false);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
