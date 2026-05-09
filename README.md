# Obsidian Claude Code Sidebar

在 Obsidian 侧边栏中内置 Claude Code 风格的 AI 对话助手，自动读取 Claude Code CLI 配置，直接与你的笔记交互。

## 功能

- **侧边栏对话** — 在 Obsidian 右侧边栏中与 AI 对话，支持 Markdown 渲染
- **自动读取 Claude Code 配置** — 无需手动配置 API Key，自动从 `~/.claude/settings.json` 加载
- **Vault 文件上下文** — 通过 `@` 提及或点击 `+ Add File` 将笔记加入对话上下文
- **直接修改笔记** — AI 以特定格式输出编辑内容，点击 Apply 按钮即可写入文件
- **流式响应** — 桌面端实时流式显示 AI 回复
- **对话管理** — 多对话支持，历史记录持久化，切换/新建/删除对话
- **主题自适应** — 使用 Obsidian CSS 变量，自动适配亮色/暗色主题

## 安装

### 手动安装

1. 下载 `main.js`、`manifest.json`、`styles.css`
2. 放入 Vault 的插件目录：`<vault>/.obsidian/plugins/claude-code-sidebar/`
3. 在 Obsidian 设置 → 社区插件中启用 **Claude Code Sidebar**

### 开发构建

```bash
git clone <repo-url>
cd obsidian-claude-code-sidebar
npm install
npm run dev    # 开发模式 (watch)
npm run build  # 生产构建
```

## 配置

### 自动配置 (推荐)

如果你已经配置了 Claude Code CLI (`~/.claude/settings.json`)，插件启动时会自动读取：

- `ANTHROPIC_BASE_URL` → API 地址
- `ANTHROPIC_AUTH_TOKEN` → 认证令牌
- `ANTHROPIC_MODEL` → 模型名称

支持任何 Anthropic 兼容 API（如 DeepSeek、OpenRouter 等）。

### 手动配置

在插件设置页面手动填写：

| 设置项 | 说明 |
|--------|------|
| API Base URL | API 端点地址 |
| API Key | 认证密钥 |
| Model | 模型名称 |
| Max Tokens | 最大输出 token 数 |
| System Prompt | 自定义系统提示词 |

## 使用方法

1. 点击左侧 Ribbon 栏的消息图标，或使用命令面板 (`Ctrl+P`) 搜索 "Open Claude Code Sidebar"
2. 在输入框中输入消息，按 `Enter` 发送（`Shift+Enter` 换行）
3. 输入 `@` 搜索并添加 Vault 文件作为对话上下文
4. 点击 `+ Add File` 浏览最近修改的文件
5. 点击标题栏切换/新建/删除对话

### 编辑笔记

当你要求 AI 修改笔记时，它会以特殊格式输出：

````markdown
```markdown:path/to/note.md
完整的文件内容
```
````

点击 **Apply** 按钮即可将内容写入对应文件。

## 项目结构

```
├── main.ts              # 插件入口
├── manifest.json        # 插件清单
├── styles.css           # 样式
├── package.json         # 依赖
├── tsconfig.json        # TypeScript 配置
├── esbuild.config.mjs   # 构建配置
└── src/
    ├── settings.ts      # 设置页面和默认配置
    ├── api.ts           # Claude API 客户端 (HTTPS SSE + requestUrl)
    ├── context.ts       # Vault 文件上下文管理
    └── views/
        └── ChatView.ts  # 侧边栏聊天视图
```

## 技术实现

- **双路径 API**：桌面端 Node.js HTTPS SSE 流式请求，移动端 Obsidian `requestUrl` 降级
- **配置加载**：直接读取 `~/.claude/settings.json`，合并 `settings.local.json`
- **上下文管理**：Vault 文件扫描、模糊搜索、内容注入
- **编辑解析**：正则匹配 ` ```markdown:路径 ` 格式的编辑块
- **持久化**：对话数据存储在插件 `data.json` 中

## 许可

MIT
