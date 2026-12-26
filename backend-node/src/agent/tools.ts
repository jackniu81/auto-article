import { tool } from "langchain";
import { z } from "zod";
import { writePost } from "../services/hexo_writer.js";
import { logWarn } from "../logger.js";

const SCOPE = "article_pipeline.tools";

async function tavilySearch(query: string): Promise<string> {
  /** 联网搜索，返回与 query 相关的最新资料（JSON 字符串）。 */
  const apiKey = (process.env.TAVILY_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error(
      "未配置 TAVILY_API_KEY，请复制 backend-node/.env.example 为 backend-node/.env 并填写密钥。",
    );
  }
  try {
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: 5,
        topic: "general",
      }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      throw new Error(`Tavily HTTP ${res.status}`);
    }
    const data = await res.json();
    return JSON.stringify(data, null, 0).slice(0, 4000);
  } catch (exc) {
    const err = exc instanceof Error ? exc : new Error(String(exc));
    logWarn(SCOPE, `tavily_search failed: ${err.name}: ${err.message}`);
    return JSON.stringify({
      error: "搜索暂时不可用，请根据已知知识库回答。",
      details: err.message,
    });
  }
}

export const tavilySearchTool = tool(tavilySearch, {
  name: "tavily_search",
  description: "联网搜索，返回与 query 相关的最新资料（JSON 字符串）。",
  schema: z.object({ query: z.string().describe("搜索关键词") }),
});

export const presentTopicsTool = tool(
  async ({ topics }: { topics: string[] }) => "TOPICS_PRESENTED",
  {
    name: "present_topics",
    description: "展示 10 个备选选题给人选择。调用会触发人工中断。",
    schema: z.object({ topics: z.array(z.string()) }),
  },
);

export const confirmArticleTool = tool(
  async ({ title, content }: { title: string; content: string }) =>
    "ARTICLE_CONFIRMED",
  {
    name: "confirm_article",
    description: "展示文章初稿给人编辑确认。调用会触发人工中断。",
    schema: z.object({ title: z.string(), content: z.string() }),
  },
);

export const saveHexoPostTool = tool(
  async ({ title, content }: { title: string; content: string }) =>
    writePost(title, content),
  {
    name: "save_hexo_post",
    description: "将最终标题和正文保存为 Hexo 格式 Markdown，返回文件路径。",
    schema: z.object({ title: z.string(), content: z.string() }),
  },
);

export const AGENT_TOOLS = [
  tavilySearchTool,
  presentTopicsTool,
  confirmArticleTool,
  saveHexoPostTool,
];
