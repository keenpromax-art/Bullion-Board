// Looks for keys in every file git would commit, or in the whole history with
// --history. Prints where a match is, never the match itself.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const RULES = {
  "OpenRouter or OpenAI key": /\bsk-(?:or-v1-|proj-)?[A-Za-z0-9]{32,}/,
  "Anthropic key": /\bsk-ant-[\w-]{20,}/,
  "AWS key": /\bAKIA[0-9A-Z]{16}\b/,
  "GitHub token": /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{40,})/,
  "Google key": /\bAIza[\w-]{35}/,
  "Slack token or webhook": /\bxox[abprs]-[\w-]{10,}|hooks\.slack\.com\/services\/T\w+\/B\w+\/\w+/,
  "Discord webhook": /discord\.com\/api\/webhooks\/\d+\/[\w-]{20,}/,
  "Private key": /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  "Key assigned in text": /\b(?:OPENROUTER_API_KEY|FRED_API_KEY|LIVE_LINK_KEY|SENTRY_DSN|VERCEL_TOKEN)\s*=\s*["']?[A-Za-z0-9:/_.@-]{16,}/,
};
const git = (...a) => execFileSync("git", a, { encoding: "utf8", maxBuffer: 1 << 30 });
const found = [];
const check = (where, text) => { for (const [name, re] of Object.entries(RULES)) if (re.test(text)) found.push(`${name}: ${where}`); };

if (process.argv.includes("--history")) {
  let at = "";
  for (const line of git("log", "--all", "-p", "--no-color", "--format=commit %h").split("\n")) {
    if (line.startsWith("commit ")) at = line.slice(7);
    else if (line.startsWith("+")) check(`commit ${at}`, line);
  }
} else {
  for (const f of git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean)) {
    if (/(^|\/)\.env(?!\.example$)/.test(f)) found.push(`Environment file would be committed: ${f}`);
    if (!fs.existsSync(f) || fs.statSync(f).size > 3_000_000) continue;
    fs.readFileSync(f, "utf8").split("\n").forEach((l, i) => check(`${f}:${i + 1}`, l));
  }
}
if (found.length) { console.error([...new Set(found)].join("\n")); process.exit(1); }
console.log("No secrets found.");
