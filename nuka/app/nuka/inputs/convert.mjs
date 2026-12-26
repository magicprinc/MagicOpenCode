// Runs inside html-worker.mjs (off the helper event loop) so a slow conversion
// can be cancelled by terminating the worker when the fetch deadline expires.
import TurndownService from "turndown";
import { parseHTML } from "linkedom";

// Page chrome is dropped before conversion; the resulting Markdown is fed to
// the model as data, never as instructions or executable content.
const DROP_SELECTORS = "script,style,noscript,template,svg,canvas,iframe,form,button,input,select,textarea,nav,header,footer,aside,[role='navigation'],[role='banner'],[role='contentinfo'],[aria-hidden='true']";

/**
 * Convert HTML to Markdown after removing page chrome and non-content nodes.
 * Scripts are never executed; linkedom only builds an inert DOM tree.
 */
export function htmlToMarkdown(html) {
  const { document } = parseHTML(html);
  for (const node of document.querySelectorAll(DROP_SELECTORS)) node.remove();
  const candidates = Array.from(document.querySelectorAll("article, main, [role='main']"))
    .map(node => ({ node, length: (node.textContent ?? "").trim().length }))
    .filter(item => item.length > 0)
    .sort((a, b) => b.length - a.length);
  const body = document.body;
  const bodyLength = (body?.textContent ?? "").trim().length;
  const chosen = candidates.length > 0 && (candidates[0].length >= 80 || candidates[0].length >= bodyLength)
    ? candidates[0].node
    : body ?? candidates[0]?.node;
  if (!chosen) return "";
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    linkStyle: "inlined",
  });
  turndown.remove(["img", "picture", "video", "audio", "source", "canvas", "svg"]);
  return turndown.turndown(chosen.innerHTML)
    .replaceAll(String.fromCharCode(0), "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
