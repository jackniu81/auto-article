import { appendFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { LOG_FILE } from "./config.js";

const MAX_BYTES = 2_000_000;
const BACKUPS = 3;

function rotateIfNeeded(): void {
  try {
    if (statSync(LOG_FILE).size <= MAX_BYTES) return;
  } catch {
    return; // 文件不存在，无需轮转
  }
  for (let i = BACKUPS; i >= 1; i--) {
    const src = i === 1 ? LOG_FILE : `${LOG_FILE}.${i - 1}`;
    try {
      renameSync(src, `${LOG_FILE}.${i}`);
    } catch {
      /* 备份不存在则跳过 */
    }
  }
}

function write(level: string, scope: string, msg: string): void {
  const line = `${new Date().toISOString()} ${level} ${scope} ${msg}\n`;
  try {
    mkdirSync(path.dirname(LOG_FILE), { recursive: true });
    rotateIfNeeded();
    appendFileSync(LOG_FILE, line);
  } catch {
    /* 日志失败不影响主流程 */
  }
  const out = level === "ERROR" ? console.error : console.log;
  out(line.trimEnd());
}

export function logInfo(scope: string, msg: string): void {
  write("INFO", scope, msg);
}

export function logWarn(scope: string, msg: string): void {
  write("WARN", scope, msg);
}
