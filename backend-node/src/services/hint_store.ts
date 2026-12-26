import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { LAST_HINT_FILE } from "../config.js";

export function readLastHint(): string {
  if (!existsSync(LAST_HINT_FILE)) return "";
  return readFileSync(LAST_HINT_FILE, "utf-8").trim();
}

export function writeLastHint(hint: string): void {
  mkdirSync(path.dirname(LAST_HINT_FILE), { recursive: true });
  writeFileSync(LAST_HINT_FILE, (hint ?? "").trim(), "utf-8");
}
