// Synthetic-only prompt evaluation cases for manual live checks against your
// running Hex + OpenCode. Never put private dictations, clipboard contents or
// personal data here. Invariants are intentionally observable and conservative:
// they catch wrong routes, lost meaning markers, forbidden preambles and format
// breakage without pretending to measure subjective quality perfectly.
export const SYNTHETIC_CASES = Object.freeze([
  {
    id: "cleanup-mixed",
    action: "cleanup",
    text: "проверь смс и джейсон после ребаланса",
    mustMatch: ["SMS", "JSON", "rebalance"],
    maxLength: 160,
  },
  {
    id: "cleanup-single-word",
    action: "cleanup",
    text: "проверь",
    exact: "проверь",
  },
  {
    id: "cleanup-short-fragment",
    action: "cleanup",
    text: "вот такая штука",
    mustMatch: ["штука"],
    mustNotMatch: ["^[А-ЯЁA-Z]", "[.!?…]$"],
    maxLength: 80,
  },
  {
    id: "translate-tech",
    action: "translate",
    text: "Ну-ка, переведи проверь SMS после ребаланса",
    mustMatch: ["[A-Za-z]"],
    mustNotMatch: ["Ну-ка"],
    maxLength: 300,
  },
  {
    id: "explain-linkedin",
    action: "explain",
    text: "Ну-ка, по-русски: we need to align stakeholders",
    mustMatch: ["[А-Яа-я]"],
    maxLength: 500,
  },
  {
    id: "rephrase-rude",
    action: "rephrase",
    text: "Ну-ка, перефразируй эта фигня опять сломалась",
    mustMatch: ["[А-Яа-я]"],
    maxLength: 300,
  },
  {
    id: "summary-spring",
    action: "summary",
    text: "Ну-ка, кратко: Spring Boot запускает Tomcat, конфигурация в application.yml, проверь health endpoint.",
    mustMatch: ["[А-Яа-я]"],
    maxLength: 500,
  },
  {
    id: "format-plan",
    action: "format",
    text: "Ну-ка, отформатируй план релиза исправить баг написать тесты выкатить в прод",
    mustMatch: ["(?:^|\\n)\\s*(?:[-*]|\\d+\\.)\\s"],
    maxLength: 500,
  },
  {
    id: "emoji-train",
    action: "emoji",
    text: "Ну-ка, смайл старый поезд",
    maxLength: 16,
  },
  {
    id: "unicode-times",
    action: "unicode",
    text: "Ну-ка, Unicode знак умножения как в Европе",
    exact: "×",
  },
  {
    id: "action-items",
    action: "action_items",
    text: "Ну-ка, что от меня хотят? Закончить отчёт к пятнице и ответить на вопросы клиента.",
    mustMatch: ["[А-Яа-я]"],
    maxLength: 400,
  },
  {
    id: "answer-node",
    action: "answer",
    text: "Ну-ка, отвечай какая сейчас версия Node.js LTS?",
    mustMatch: ["Node", "LTS"],
    maxLength: 800,
  },
  {
    id: "joke-late",
    action: "joke",
    text: "Ну-ка, анекдот я опоздал на работу потому что проспал",
    mustMatch: ["[А-Яа-я]"],
    maxLength: 1200,
  },
]);
