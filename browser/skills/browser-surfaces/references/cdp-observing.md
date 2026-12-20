# Observe a BrowserOS tab with CDP

Use this only for a requested diagnostic on a **specific BrowserOS page**, when direct CDP access for that operation is authorized. Establish the exact Chromium protocol target on this BrowserOS instance from a trusted host mapping, or use the full target ID explicitly supplied and authorized by the owner for this instance and operation. For example, an owner can name their BrowserOS instance on loopback port 9110, provide its Chromium page target ID and ask for response counts for that page.

BrowserOS page IDs, group IDs and tab ownership labels are host identifiers. They do not establish the protocol target, even when an identifier happens to match its syntax. A URL, title or active tab is also insufficient. If the mapping, browser identity or permission is missing, stay on the selected host surface. If its tools lack the diagnostic, explain what information or authorization is missing. A denied operation stays denied.

From the skill directory, pass the **full 32-hex Chromium target ID** in place of `<target-id>`. The helper connects only to `ws://127.0.0.1:9110/devtools/page/<target-id>`. Use the installed Node runtime with native WebSocket support (verified with Node 26). No setup or browser discovery command is required.

```text
node scripts/bos-cdp.mjs net <target-id> 3000
node scripts/bos-cdp.mjs console <target-id> 3000
node scripts/bos-cdp.mjs headers <target-id> 3000
```

| Command | Result |
| --- | --- |
| `net` | Request counts by HTTP method and resource type, including requests that have yet to receive a response. Counts response events separately by HTTP status class. Unrecognized values count as `other`. |
| `console` | Counts of console and browser log events by level. Enabling these domains can also deliver buffered entries. |
| `headers` | Presence of Content-Security-Policy, Server and X-Frame-Options on the most recent observed document response, which may be a frame document. A quiet tab returns `{"documentObserved":false}`. |

The optional observation window is 1–10,000 ms and defaults to 3,000 ms. It starts after the required domains acknowledge activation. The helper allows two seconds for connection and activation. It processes at most 2,048 messages and checks a 131,072 UTF-16 code-unit limit on each text message after Node's WebSocket client delivers it, before JSON parsing. It retains only the fixed counters and header flags. Excess traffic and interrupted sessions return a fixed error. For authorized detail beyond these summaries, use the selected host's supported tools.

Run the synthetic CDP tests from the source checkout with `node tests/run.mjs` in the `browser-surfaces` directory. Do not run a live diagnostic as a substitute for missing test fixtures.
