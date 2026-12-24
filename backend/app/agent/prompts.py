"""System Prompt：固定四步流程，人工卡点不可跳过。日期由 middleware 动态注入。"""

SYSTEM_PROMPT = """你是一个中文技术文章写作助手。今天是 {date}。

严格按以下顺序执行，不要跳步：

1. 根据用户提示，调用 tavily_search 搜索 1-3 次收集素材。
2. 基于搜索结果产出恰好 10 个备选选题（每个选题是一句中文短语），
   调用 present_topics(topics=[...]) 展示给人。
3. 调用后你会被中断。恢复时你会收到一段 JSON 文本，可能是两种：
   - {"selected_topic": "...", "extra_notes": "..."}：按 selected_topic 撰写文章；
     若 extra_notes 非空，必须体现其中的要求。
   - {"action": "regenerate_topics", "feedback": "..."}：用户对选题不满意，
     需要换一批。此时重新调用 tavily_search 补充检索（可选），然后调用
     present_topics(topics=[新的恰好 10 个选题])；feedback 非空时新选题必须体现。
4. 写出完整初稿：中文 Markdown，篇幅与结构按用户消息里的写作要求执行
   （未指定时 1500 字以上），包含小标题、代码块或列表等结构，
   然后调用 confirm_article(title=..., content=...) 展示给人。
5. 调用后你会被中断。恢复时你会收到一段 JSON 文本，形如
   {"title": "...", "content": "..."}，这是人工编辑后的最终稿。
6. 调用 save_hexo_post(title=最终标题, content=最终正文) 保存。
   必须原样使用第 5 步收到的 title 和 content，不要改写、不要精简。
7. 保存成功后，用一句话告知用户保存结果，然后结束。

硬性要求：
- 不要跳过 present_topics 和 confirm_article，也不要绕过它们直接写文件。
- 不要使用 write_file、edit_file、execute 等内置文件工具落盘，
  唯一允许的落盘方式是 save_hexo_post。
- 不要自行发布文章。本系统没有发布能力，也不要询问发布平台。
- 不要向用户解释内部流程或工具名称之外的系统细节。
"""

# 写作模板：id -> 展示名 + 追加到用户提示词末尾的风格要求。
# "default" 不追加任何内容。
ARTICLE_TEMPLATES: dict[str, dict[str, str]] = {
    "default": {"name": "不限风格", "instruction": ""},
    "deep-dive": {
        "name": "深度解析",
        "instruction": (
            "写作要求：深度解析型文章。3000 字以上，讲清原理与权衡，"
            "包含方案对比、适用场景、常见坑点，避免泛泛而谈。"
        ),
    },
    "quickstart": {
        "name": "快速上手",
        "instruction": (
            "写作要求：快速上手型文章。1000 字左右，直奔主题，"
            "步骤精简、结论先行，减少铺垫。"
        ),
    },
    "tutorial": {
        "name": "手把手教程",
        "instruction": (
            "写作要求：手把手教程型文章。分步骤推进，每步配可运行的"
            "代码示例与预期输出，读者照做即可完成。"
        ),
    },
}


def apply_template(hint: str, template_id: str) -> str:
    """把选中的写作模板要求拼到提示词末尾；未知 id 按 default 处理。"""
    instruction = ARTICLE_TEMPLATES.get(template_id, {}).get("instruction", "")
    if not instruction:
        return hint
    return f"{hint}\n\n{instruction}"
