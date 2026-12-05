#!/usr/bin/env node
// Blocks edits that add one-letter variable names to TypeScript files.
import { readFileSync } from "node:fs";

const event = JSON.parse(readFileSync(0, "utf8"));
const toolInput = event.tool_input ?? {};
const filePath = String(toolInput.file_path ?? "");

if (!/\.tsx?$/.test(filePath)) process.exit(0);

const editTexts = Array.isArray(toolInput.edits)
  ? toolInput.edits.map((edit) => edit.new_string)
  : [];
const newText = [toolInput.content, toolInput.new_string, ...editTexts]
  .filter((text) => typeof text === "string")
  .join("\n");

const offenders = new Set();
const isOneLetter = (name) => /^[A-Za-z]$/.test(name);

const singleNamePatterns = [
  /\b(?:const|let|var)\s+([A-Za-z])\s*(?:[=:;,]|\bof\b|\bin\b)/g,
  /\bcatch\s*\(\s*([A-Za-z])\s*\)/g,
  /(?<![\w$.])([A-Za-z])\s*=>/g,
];
const parameterListPatterns = [
  /\(([^()]*)\)\s*(?::[^=;{]+)?=>/g,
  /\bfunction\s*\w*\s*\(([^()]*)\)/g,
];

for (const pattern of singleNamePatterns) {
  for (const match of newText.matchAll(pattern)) offenders.add(match[1]);
}
for (const pattern of parameterListPatterns) {
  for (const match of newText.matchAll(pattern)) {
    for (const parameter of match[1].split(",")) {
      const name = parameter
        .split(":")[0]
        .replace(/[?\s]/g, "")
        .replace(/^\.\.\./, "");
      if (isOneLetter(name)) offenders.add(name);
    }
  }
}

if (offenders.size > 0) {
  console.error(
    `Blocked: one-letter variable name(s) ${[...offenders].join(", ")} in ${filePath}. Use meaningful names.`,
  );
  process.exit(2);
}
process.exit(0);
