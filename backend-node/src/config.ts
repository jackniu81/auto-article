import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config as loadEnv } from "dotenv";
import { ChatOpenAI } from "@langchain/openai";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const BASE_DIR = path.resolve(HERE, "..");

loadEnv({ path: path.join(BASE_DIR, ".env") });

export const DATA_DIR = path.resolve(
  BASE_DIR,
  process.env.DATA_DIR ?? "data",
);
export const POSTS_DIR = path.resolve(
  BASE_DIR,
  process.env.POSTS_DIR ?? "posts",
);
export const CHECKPOINT_DB = path.join(DATA_DIR, "checkpoints.sqlite");
export const LAST_HINT_FILE = path.join(DATA_DIR, "last_hint.txt");
export const LOG_FILE = path.join(DATA_DIR, "app.log");
export const PORT = Number(process.env.PORT ?? 8000);

export const DEFAULT_MODEL = "Qwen/Qwen2.5-7B-Instruct";
export const BASE_URL = "https://api.siliconflow.cn/v1";

let model: ChatOpenAI | null = null;

/** 惰性创建 LLM，缺少 API Key 时给出可读错误而不是导入即崩。 */
export function getModel(): ChatOpenAI {
  if (model === null) {
    const apiKey = (process.env.SILICONFLOW_API_KEY ?? "").trim();
    if (!apiKey) {
      throw new Error(
        "未配置 SILICONFLOW_API_KEY，请复制 backend-node/.env.example 为 backend-node/.env 并填写密钥。",
      );
    }
    model = new ChatOpenAI({
      model: process.env.SF_MODEL ?? DEFAULT_MODEL,
      apiKey,
      configuration: { baseURL: BASE_URL },
      temperature: 0.7,
      timeout: 60_000,
    });
  }
  return model;
}

export function ensureDirs(): void {
  mkdirSync(DATA_DIR, { recursive: true });
  mkdirSync(POSTS_DIR, { recursive: true });
}
