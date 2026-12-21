import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { SECRET_KEY_PATTERN } from "../../hex/scripts/restore-hex-settings.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const nukaRoot = join(testDir, "..");
const opencodeTemplatePath = join(nukaRoot, "config", "opencode", "opencode.template.json");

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
