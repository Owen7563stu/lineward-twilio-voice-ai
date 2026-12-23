import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const TARGET_EXTENSIONS = new Set([".md", ".ts", ".tsx"]);
const IGNORE_DIRS = new Set([
  "node_modules",
  ".next",
  ".git",
  "coverage",
  "dist",
]);
const IGNORE_FILES = new Set(["audit-humanizer.mjs"]);

const BANNED_AI_PATTERNS = [
  { label: "delve", regex: /\bdelve(s|d|ing)?\b/i },
  { label: "seamless", regex: /\bseamless(ly)?\b/i },
  { label: "robust", regex: /\brobust(ness)?\b/i },
  { label: "comprehensive", regex: /\bcomprehensive(ly)?\b/i },
  { label: "leverage", regex: /\bleverag(e|es|ed|ing)\b/i },
  { label: "empower", regex: /\bempower(s|ed|ing|ment)?\b/i },
  { label: "unlock", regex: /\bunlock(s|ed|ing)\b/i },
  { label: "serves as / stands as", regex: /\b(serves|stands)\s+as\b/i },
  { label: "pivotal", regex: /\bpivotal\b/i },
  { label: "testament", regex: /\btestament\b/i },
  { label: "tapestry", regex: /\btapestry\b/i },
  { label: "vibrant", regex: /\bvibrant\b/i },
  { label: "groundbreaking", regex: /\bgroundbreaking\b/i },
  { label: "cutting-edge", regex: /\bcutting-edge\b/i },
  { label: "next-gen", regex: /\bnext-gen(eration)?\b/i },
  { label: "game-changer", regex: /\bgame-chang(er|ing)\b/i },
  { label: "fostering", regex: /\bfoster(s|ed|ing)?\b/i },
  { label: "underscores", regex: /\bunderscor(e|es|ed|ing)\b/i },
  { label: "intricate / interplay", regex: /\b(intricate|intricacies|interplay)\b/i },
  { label: "evolving landscape", regex: /\bevolving\s+landscape\b/i },
  { label: "boasts a", regex: /\bboasts\s+a\b/i },
  { label: "let's dive in / without further ado", regex: /\b(let's\s+dive\s+in|without\s+further\s+ado|here's\s+what\s+you\s+need\s+to\s+know)\b/i },
  { label: "at its core / make no mistake", regex: /\b(at\s+its\s+core|make\s+no\s+mistake|the\s+real\s+question\s+is)\b/i },
  { label: "in conclusion / future looks bright", regex: /\b(in\s+conclusion|the\s+future\s+looks\s+bright|exciting\s+times\s+lie\s+ahead)\b/i },
  { label: "em-dash (—)", regex: /\u2014/ },
  { label: "curly quotes", regex: /[\u201C\u201D\u2018\u2019]/ },
  {
    label: "decorative emojis",
    regex: /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u,
  },
];

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (
      TARGET_EXTENSIONS.has(path.extname(entry.name)) &&
      !IGNORE_FILES.has(entry.name)
    ) {
      out.push(full);
    }
  }
  return out;
}

const files = walkFiles(ROOT);
const violations = [];

for (const file of files) {
  const rel = path.relative(ROOT, file);
  const lines = fs.readFileSync(file, "utf8").split("\n");
  lines.forEach((line, idx) => {
    for (const rule of BANNED_AI_PATTERNS) {
      if (rule.regex.test(line)) {
        violations.push(`${rel}:${idx + 1} [${rule.label}] -> ${line.trim()}`);
      }
    }
  });
}

if (violations.length > 0) {
  console.error(`Humanizer audit FAILED with ${violations.length} violation(s):`);
  for (const v of violations) {
    console.error(`  - ${v}`);
  }
  process.exit(1);
}

console.log(
  `Humanizer 34-pattern audit PASSED: 0 banned AI clichés, 0 em-dashes, 0 curly quotes, 0 decorative emojis across ${files.length} files.`
);
