import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { stringify } from "yaml";
import { POSTS_DIR } from "../config.js";

const SLUG_MAX_LEN = 80;

function slugify(title: string): string {
  const slug = (title ?? "")
    .trim()
    .replace(/[^\p{L}\p{N}_-]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, SLUG_MAX_LEN);
  if (slug) return slug;
  const now = new Date();
  return `post-${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function uniquePath(stem: string): string {
  /** 同名文章不覆盖，追加 -2/-3 后缀。 */
  let file = path.join(POSTS_DIR, `${stem}.md`);
  let index = 2;
  while (existsSync(file)) {
    file = path.join(POSTS_DIR, `${stem}-${index}.md`);
    index += 1;
  }
  return file;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function writePost(title: string, content: string): string {
  mkdirSync(POSTS_DIR, { recursive: true });
  const file = uniquePath(slugify(title));
  const now = new Date();
  const front = {
    title,
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`,
    tags: [] as string[],
    categories: [] as string[],
  };
  const text =
    "---\n" +
    stringify(front, { indent: 2 }) +
    "---\n\n" +
    (content ?? "").trim() +
    "\n";
  writeFileSync(file, text, "utf-8");
  return file;
}
