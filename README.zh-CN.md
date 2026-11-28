<div align="center">

# Afterimage

**看清压缩丢掉了什么，搜得到，找得回。**

支持 Claude Code 和 Codex · 免费开源 · 不联网

[官网和演示](https://lucasyanzy.github.io/afterimage/) · [English](README.md) · [安装](#安装)

<img src="docs/og.png" width="760" alt="Afterimage：看见并找回压缩丢掉的内容">

</div>

对话变长后，Claude Code 和 Codex 会自动"压缩"：把早先的内容换成一段摘要。摘要只留大意，细节会丢：那条命令的原文、报错的完整内容、被你否决的那段代码、三小时前定下的决定。官方没有任何办法让你看到丢了什么，也找不回来。

很多人在要这个功能：[claude-code #27242](https://github.com/anthropics/claude-code/issues/27242)（压缩后无法回看之前的内容）、[#17428](https://github.com/anthropics/claude-code/issues/17428)（希望能有选择地恢复）、[codex #4106](https://github.com/openai/codex/issues/4106)（希望控制自动压缩）。

好消息是：**两个应用其实都把原文留在了本地**。Afterimage 把它们找出来，给你一条回去的路。

## 功能

- **看清每次压缩**：什么时候发生、压缩前后各多少 token，以及被总结掉的每一轮（带编号）。
- **搜索丢掉的内容**："压缩前那个数据库迁移报错是什么？"Afterimage 会在原始的提问、回复、报错和工具调用里搜。
- **找回原文**：把选中的几轮一字不差地放回当前对话，让模型照着原文工作，而不是照着摘要猜。
- **钉住必须保留的东西**："钉住：数据库用 Postgres 16。"钉住的内容会作为"必须保留"交给压缩，每次压缩后还会重新加回来。
- **卡片浏览**：在 Claude 桌面版里，卡片按压缩分组列出丢掉的轮次，输入即筛选，勾选后一键找回。
- **压缩后的提醒**：每次压缩刚结束，模型会被告知"刚才总结掉了 N 轮，原文还在，可以搜索和找回"，而不是靠摘要瞎猜。

直接用大白话问就行：*"压缩丢了什么？"*、*"把压缩前那个报错找回来"*、*"钉住：永远不要提交 .env"*、*"打开被压缩的内容看看"*。

## 安装

需要 Node.js 18 或更新版本。

### Claude Code（桌面版或命令行）

```bash
claude plugin marketplace add LucasYanzy/afterimage
```

```bash
claude plugin install afterimage@afterimage
```

开一个新会话，输入 `/afterimage`：会列出被压缩掉的内容（当前会话的，或你最近一次被压缩的会话）；`/afterimage 12-15` 找回这几轮，`/afterimage 关键词` 搜索。

### Codex

```bash
git clone https://github.com/LucasYanzy/afterimage.git && codex plugin marketplace add "$PWD/afterimage"
```

然后在 Codex → Plugins 里安装 **Afterimage**，问一句"这次对话压缩丢了什么？"

## 原理

- **Claude Code** 把每个会话写在 `~/.claude/projects/…/<会话>.jsonl`。压缩时会写入一条分界记录，分界之前的消息仍然留在文件里。Afterimage 按分界把文件切成几段。压缩后分叉或续接出来的会话只带摘要，Afterimage 会找到它来自的那个会话（压缩元数据相同），从那里读原文。
- **Codex** 写在 `~/.codex/sessions/…/rollout-*.jsonl`，每次压缩记一条 `compacted`，之前的消息也都还在。
- **找回**通过 MCP 工具实现：工具返回的内容会成为当前对话上下文的一部分。
- **钉住**用的是压缩前的钩子（Claude Code 会把钩子的输出当作压缩指令），并在压缩后会话重启时重新加回来。
- 一个钩子会记录当前会话对应哪个记录文件，所以工具总能读到正确的对话。

## 隐私

Afterimage 只读取你的应用本来就存在本机的会话记录，从不修改，不联网，不调用模型，也不需要 API 密钥。钉住的内容存在 `~/.afterimage/pins`。

## 限制

- 只能找回应用留在本地的内容。如果你删除了会话文件，那部分就没了。
- 每次找回最多约 3 万字符，请一次找回几轮。
- Codex 不同版本对钩子的支持不一样；如果某次 Codex 压缩没能保留钉住的内容，压缩后也会重新加回来。

## 开发

```bash
node --test tests/afterimage.test.cjs
claude plugin validate plugin
```

## 许可

MIT。Afterimage 是独立项目，与 Anthropic、OpenAI 无关联。
