// Hex runs this file in embedded QuickJS, not Node. Only the small launcher
// lives here; execFile starts the helper with JSON on stdin (no shell, no text
// in process arguments). Only foreground desktop dictations are eligible, and
// any failure keeps Hex's local text as the safe fallback.
//
// This file is also the launcher template: NODE is resolved from PATH and
// HELPER points at the current clone of this repository so code lives in one
// place. hex/scripts/deploy-hex.mjs rewrites NODE and HELPER when installing a
// portable copy into ~/.config/hex/nuka.
import { defineHexConfig } from "@hex/commands";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);
const NODE = "node";
const HELPER = "C:\\opt\\zi_infra\\MagicOpenCode\\nuka\\app\\nuka\\bridge.mjs";
const MAX_INPUT_CHARS = 20000;

export default defineHexConfig({
  transformations: {
    "nuka-voice": {
      name: "Ну-ка: голосовой помощник",
      description: "Чистит обычную диктовку и выполняет команды «Ну-ка» через работающий OpenCode",
      timeout: 30000,
      transform: async (text, context) => {
        if (context?.source !== "dictation" || typeof context.application !== "string" || !context.application.trim() || text.length > MAX_INPUT_CHARS) {
          return text;
        }
        try {
          const { stdout } = await run(NODE, [HELPER], {
            input: JSON.stringify({
              text,
              context: { source: context.source, application: context.application },
            }),
            timeout: 29000,
            maxBuffer: 65536,
          });
          const result = JSON.parse(stdout);
          return typeof result?.text === "string" ? result.text : text;
        } catch {
          return text;
        }
      },
    },
  },
});
