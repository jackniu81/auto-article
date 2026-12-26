import { existsSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, stringify } from "yaml";
import { POSTS_DIR } from "../config.js";

const FRONT_MATTER_RE = /^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/;

function readFrontMatter(file: string): { meta: Record<string, unknown>; body: string } {
  const text = readFileSync(file, "utf-8");
  const match = FRONT_MATTER_RE.exec(text);
  if (!match) return { meta: {}, body: text };
  let meta: unknown;
  try {
    meta = parse(match[1]);
  } catch {
    meta = {};
  }
  if (meta === null || typeof meta !== "object" || Array.isArray(meta)) meta = {};
  return { meta: meta as Record<string, unknown>, body: match[2] };
}

export function listPosts(): Array<Record<string, unknown>> {
  /** 按修改时间倒序返回文章摘要。 */
  if (!existsSync(POSTS_DIR)) return [];
  const posts: Array<Record<string, unknown>> = [];
  for (const name of readdirSync(POSTS_DIR)) {
    if (!name.endsWith(".md")) continue;
    const file = path.join(POSTS_DIR, name);
    try {
      const { meta } = readFrontMatter(file);
      const stat = statSync(file);
      posts.push({
        file: name,
        title: String(meta.title ?? path.basename(name, ".md")),
        date: String(meta.date ?? ""),
        tags: meta.tags ?? [],
        categories: meta.categories ?? [],
        modified: stat.mtimeMs / 1000,
      });
    } catch {
      continue;
    }
  }
  posts.sort((a, b) => Number(b.modified) - Number(a.modified));
  return posts;
}

export class PostNotFoundError extends Error {}
export class InvalidFilenameError extends Error {}

function resolvePath(filename: string): string {
  /** 文件名做路径穿越校验，返回 posts/ 下的绝对路径。 */
  const name = path.basename(filename);
  if (name !== filename || !name.endsWith(".md")) {
    throw new InvalidFilenameError("非法的文章文件名。");
  }
  const file = path.join(POSTS_DIR, name);
  if (!existsSync(file) || !statSync(file).isFile()) {
    throw new PostNotFoundError(`文章不存在：${name}`);
  }
  return file;
}

export function readPost(filename: string): Record<string, unknown> {
  /** 读取单篇文章正文（不含 front matter）。 */
  const file = resolvePath(filename);
  const { meta, body } = readFrontMatter(file);
  return {
    file: path.basename(file),
    title: String(meta.title ?? path.basename(file, ".md")),
    date: String(meta.date ?? ""),
    tags: meta.tags ?? [],
    categories: meta.categories ?? [],
    content: body.trim(),
  };
}

export function updatePost(filename: string, title: string, content: string): Record<string, unknown> {
  /** 覆盖保存文章的标题与正文，保留其余 front matter 字段不变。 */
  const file = resolvePath(filename);
  const { meta } = readFrontMatter(file);
  meta.title = title || String(meta.title ?? path.basename(file, ".md"));
  const text =
    "---\n" +
    stringify(meta, { indent: 2 }) +
    "---\n\n" +
    (content ?? "").trim() +
    "\n";
  writeFileSync(file, text, "utf-8");
  return readPost(filename);
}

export function deletePost(filename: string): void {
  /** 删除 posts/ 下的文章文件。 */
  unlinkSync(resolvePath(filename));
}
