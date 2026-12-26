import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { POSTS_DIR } from "../config.js";

const CLI_NAME = "wechatsync";
const CONNECT_TIMEOUT_MS = 30_000;
const RUN_TIMEOUT_S = 300;
const PLATFORM_RE = /^[a-z0-9_-]+$/;

export class PublishUnavailable extends Error {}

function cliPath(): string | null {
  // 优先从 PATH 找 wechatsync / wechatsync.cmd
  const pathEnv = process.env.PATH ?? "";
  const exts = process.platform === "win32" ? [".cmd", ".exe", ".bat", ""] : [""];
  for (const dir of pathEnv.split(path.delimiter)) {
    for (const ext of exts) {
      const candidate = path.join(dir, CLI_NAME + ext);
      if (candidate && existsSync(candidate)) return candidate;
    }
  }
  return null;
}

function defaultPlatforms(): string[] {
  return (process.env.WECHATSYNC_PLATFORMS ?? "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

function buildCmd(exe: string, args: string[]): { cmd: string; argv: string[] } {
  if (exe.toLowerCase().endsWith(".cmd") || exe.toLowerCase().endsWith(".bat")) {
    return { cmd: "cmd", argv: ["/c", exe, ...args] };
  }
  return { cmd: exe, argv: args };
}

interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

function runCli(args: string[], timeoutMs: number): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    const exe = cliPath();
    if (!exe) {
      reject(
        new PublishUnavailable(
          "未找到 wechatsync CLI，请先执行 npm install -g @wechatsync/cli",
        ),
      );
      return;
    }
    const { cmd, argv } = buildCmd(exe, args);
    const child = spawn(cmd, argv, { windowsHide: true });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("wechatsync 同步超时，请检查 Chrome 扩展连接。"));
    }, timeoutMs);
    child.stdout.on("data", (d) => (stdout += d.toString()));
    child.stderr.on("data", (d) => (stderr += d.toString()));
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ stdout, stderr, code });
    });
  });
}

async function run(args: string[], timeoutS: number): Promise<Record<string, unknown>> {
  const { stdout, stderr, code } = await runCli(args, timeoutS * 1000);
  const out = stdout.trim();
  // --json 模式下 stdout 应是纯 JSON；容错取第一个 { 到末尾
  const start = out.indexOf("{");
  if (start < 0) {
    throw new PublishUnavailable(
      `wechatsync 无有效输出（exit=${code}）：${(stderr || out).slice(0, 300)}`,
    );
  }
  try {
    return JSON.parse(out.slice(start));
  } catch (exc) {
    throw new PublishUnavailable(
      `wechatsync 输出解析失败：${exc instanceof Error ? exc.message : String(exc)}`,
    );
  }
}

function checkPlatforms(platforms: string[]): string[] {
  const cleaned = platforms.map((p) => p.trim().toLowerCase()).filter(Boolean);
  const bad = cleaned.filter((p) => !PLATFORM_RE.test(p));
  if (bad.length) {
    throw new Error(`非法平台 ID：${bad.join(", ")}`);
  }
  return cleaned;
}

export async function listPlatforms(): Promise<Record<string, unknown>> {
  /** wechatsync platforms --auth --json，返回 {total, platforms:[...]}。 */
  return run(["platforms", "--auth", "--json"], 60);
}

export async function syncFile(
  filePath: string,
  platforms?: string[] | null,
): Promise<Record<string, unknown>> {
  /** 同步单个文章文件到指定平台，返回 CLI 的 JSON 结果。

   * platforms 为空时用 WECHATSYNC_PLATFORMS，仍为空则交给 CLI 默认值。
   */
  const resolved = path.resolve(filePath);
  const postsRoot = path.resolve(POSTS_DIR);
  if (resolved !== postsRoot && !resolved.startsWith(postsRoot + path.sep)) {
    throw new Error("只能发布 posts 目录下的文章文件。");
  }
  if (!existsSync(resolved)) {
    throw new Error(`文章文件不存在：${resolved}`);
  }

  const targets = platforms?.length ? checkPlatforms(platforms) : defaultPlatforms();
  const args = [
    "sync",
    resolved,
    "--json",
    "--timeout",
    String(Number(process.env.WECHATSYNC_CONNECT_TIMEOUT_MS ?? CONNECT_TIMEOUT_MS)),
  ];
  if (targets.length) args.push("-p", targets.join(","));
  return run(
    args,
    Number(process.env.WECHATSYNC_RUN_TIMEOUT ?? RUN_TIMEOUT_S),
  );
}
