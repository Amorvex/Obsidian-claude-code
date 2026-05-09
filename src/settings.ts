import { App, PluginSettingTab, Setting } from "obsidian";

export interface ClaudeSettings {
  baseUrl: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  systemPrompt: string;
  autoIncludeCurrentFile: boolean;
  enableStreaming: boolean;
  claudeConfigFound: boolean;
}

export const DEFAULT_SETTINGS: ClaudeSettings = {
  baseUrl: "https://api.anthropic.com",
  apiKey: "",
  model: "claude-sonnet-4-20250514",
  maxTokens: 8192,
  systemPrompt:
    "You are an AI assistant inside Obsidian. You can read AND modify the user's notes. ALWAYS respond in Chinese (Simplified Chinese / 简体中文) unless the user explicitly asks in another language.\n\nIMPORTANT: When the user asks you to modify, edit, update, or create a note, you MUST output the full new file content using this exact format:\n\n```markdown:relative/path/filename.md\nfull file content here - include EVERYTHING, not just changes\n```\n\nRules:\n- Always include the COMPLETE file content in the code block, not just the changed parts\n- Use the exact file path that appears in the context (e.g., Folder/note.md)\n- For new files, propose a sensible path under the vault root\n- You can output multiple edit blocks for multiple files\n- The code block language MUST be \"markdown:path/to/file.md\"\n\nIf the user does NOT ask for file changes, just respond normally without edit blocks. Be concise.",
  autoIncludeCurrentFile: true,
  enableStreaming: true,
  claudeConfigFound: false,
};

export class ClaudeSettingTab extends PluginSettingTab {
  private plugin: { settings: ClaudeSettings; saveSettings: () => Promise<void>; reloadClaudeConfig: () => Promise<void> };

  constructor(
    app: App,
    plugin: { settings: ClaudeSettings; saveSettings: () => Promise<void>; reloadClaudeConfig: () => Promise<void> }
  ) {
    super(app, plugin as any);
    this.plugin = plugin;
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    containerEl.createEl("h2", { text: "Claude Code Sidebar" });

    // Status indicator
    const statusDiv = containerEl.createDiv({ cls: "claude-settings-status" });
    if (this.plugin.settings.claudeConfigFound) {
      statusDiv.createSpan({
        text: "已自动加载 Claude Code CLI 配置",
        cls: "claude-settings-status-ok",
      });
    } else {
      statusDiv.createSpan({
        text: "未找到 Claude Code CLI 配置，请手动填写下方设置",
        cls: "claude-settings-status-warn",
      });
    }

    // Reload Claude Code config button
    new Setting(containerEl)
      .setName("Claude Code CLI 配置")
      .setDesc("从 ~/.claude/settings.json 自动同步配置")
      .addButton((btn) => {
        btn.setButtonText("重新加载").onClick(async () => {
          await this.plugin.reloadClaudeConfig();
          this.display();
        });
      });

    // Base URL
    new Setting(containerEl)
      .setName("API Base URL")
      .setDesc("Anthropic 兼容 API 地址（从 Claude Code 配置自动填入）")
      .addText((text) => {
        text
          .setPlaceholder("https://api.anthropic.com")
          .setValue(this.plugin.settings.baseUrl)
          .onChange(async (value) => {
            this.plugin.settings.baseUrl = value.trim() || DEFAULT_SETTINGS.baseUrl;
            await this.plugin.saveSettings();
          });
      });

    // API Key
    new Setting(containerEl)
      .setName("API Key / Auth Token")
      .setDesc("从 Claude Code 配置自动填入")
      .addText((text) => {
        text
          .setPlaceholder("sk-...")
          .setValue(this.plugin.settings.apiKey)
          .onChange(async (value) => {
            this.plugin.settings.apiKey = value.trim();
            await this.plugin.saveSettings();
          });
        text.inputEl.type = "password";
      });

    // Model
    new Setting(containerEl)
      .setName("Model")
      .setDesc("模型名称（从 Claude Code 配置自动填入）")
      .addText((text) => {
        text
          .setPlaceholder("claude-sonnet-4-6")
          .setValue(this.plugin.settings.model)
          .onChange(async (value) => {
            this.plugin.settings.model = value.trim();
            await this.plugin.saveSettings();
          });
      });

    // Max Tokens
    new Setting(containerEl)
      .setName("Max Tokens")
      .setDesc("最大输出 token 数 (1024 - 64000)")
      .addSlider((slider) => {
        slider
          .setLimits(1024, 64000, 1024)
          .setValue(this.plugin.settings.maxTokens)
          .setDynamicTooltip()
          .onChange(async (value) => {
            this.plugin.settings.maxTokens = value;
            await this.plugin.saveSettings();
          });
      });

    // System Prompt
    new Setting(containerEl)
      .setName("System Prompt")
      .setDesc("自定义 system prompt（可选）")
      .addTextArea((text) => {
        text
          .setPlaceholder(DEFAULT_SETTINGS.systemPrompt)
          .setValue(this.plugin.settings.systemPrompt)
          .onChange(async (value) => {
            this.plugin.settings.systemPrompt = value;
            await this.plugin.saveSettings();
          });
        text.inputEl.rows = 3;
        text.inputEl.style.width = "100%";
      });

    // Auto-include Current File
    new Setting(containerEl)
      .setName("自动包含当前文件")
      .setDesc("自动将当前打开的文件加入对话上下文")
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.autoIncludeCurrentFile)
          .onChange(async (value) => {
            this.plugin.settings.autoIncludeCurrentFile = value;
            await this.plugin.saveSettings();
          });
      });

    // Enable Streaming
    new Setting(containerEl)
      .setName("启用流式响应")
      .setDesc("实时流式显示回复（仅桌面端；移动端自动降级）")
      .addToggle((toggle) => {
        toggle
          .setValue(this.plugin.settings.enableStreaming)
          .onChange(async (value) => {
            this.plugin.settings.enableStreaming = value;
            await this.plugin.saveSettings();
          });
      });
  }
}
