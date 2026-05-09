import { Plugin, WorkspaceLeaf, Notice } from "obsidian";
import { ChatView, VIEW_TYPE_CLAUDE_CHAT } from "./src/views/ChatView";
import { ClaudeSettings, DEFAULT_SETTINGS, ClaudeSettingTab } from "./src/settings";

declare function require(module: string): any;

interface ConversationData {
  id: string;
  title: string;
  messages: any[];
  createdAt: number;
  updatedAt: number;
}

interface PluginData {
  settings: Partial<ClaudeSettings>;
  conversations: ConversationData[];
  activeConversationId: string;
}

export default class ClaudeCodePlugin extends Plugin {
  settings!: ClaudeSettings;
  conversations: ConversationData[] = [];
  activeConversationId: string = "";

  async onload(): Promise<void> {
    await this.loadSettings();
    await this.reloadClaudeConfig();

    this.registerView(
      VIEW_TYPE_CLAUDE_CHAT,
      (leaf: WorkspaceLeaf) => {
        const view = new ChatView(
          leaf,
          () => this.settings,
          () => this.app,
          () => this.getActiveConversation(),
          (conv) => this.saveConversation(conv),
          () => this.conversations,
          (id) => this.switchConversation(id),
          () => this.createConversation(),
          (id) => this.deleteConversation(id)
        );
        return view;
      }
    );

    this.addRibbonIcon("message-square", "Open Claude Code", () => {
      this.activateView();
    });

    this.addCommand({
      id: "open-claude-code-sidebar",
      name: "Open Claude Code Sidebar",
      callback: () => this.activateView(),
    });

    this.addSettingTab(new ClaudeSettingTab(this.app, this));

    this.app.workspace.onLayoutReady(() => {
      setTimeout(() => {
        const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLAUDE_CHAT);
        if (leaves.length === 0) {
          const leaf = this.app.workspace.getRightLeaf(false);
          if (leaf) {
            leaf.setViewState({
              type: VIEW_TYPE_CLAUDE_CHAT,
              active: false,
            });
          }
        }
      }, 0);
    });

    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => {
        if (this.settings.autoIncludeCurrentFile) {
          this.handleAutoInclude();
        }
      })
    );
  }

  async onunload(): Promise<void> {
    this.app.workspace.detachLeavesOfType(VIEW_TYPE_CLAUDE_CHAT);
  }

  async loadSettings(): Promise<void> {
    const data = (await this.loadData()) as PluginData || {};
    this.settings = Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
    this.conversations = data.conversations || [];
    this.activeConversationId = data.activeConversationId || "";

    // Ensure there's always an active conversation
    if (!this.activeConversationId || !this.conversations.find(c => c.id === this.activeConversationId)) {
      if (this.conversations.length > 0) {
        this.activeConversationId = this.conversations[0].id;
      } else {
        const conv = this.createConversationInternal();
        this.activeConversationId = conv.id;
      }
      await this.persistData();
    }
  }

  async saveSettings(): Promise<void> {
    await this.persistData();
    const view = this.getChatView();
    if (view) {
      view.updateApiConfig(this.settings);
    }
  }

  async reloadClaudeConfig(): Promise<void> {
    try {
      const os = require("os");
      const fs = require("fs");
      const path = require("path");

      const homeDir = os.homedir();
      const claudeSettingsPath = path.join(homeDir, ".claude", "settings.json");
      const claudeLocalSettingsPath = path.join(homeDir, ".claude", "settings.local.json");

      if (!fs.existsSync(claudeSettingsPath)) {
        console.log("[ClaudeCode] No Claude Code settings found at:", claudeSettingsPath);
        return;
      }

      const raw = fs.readFileSync(claudeSettingsPath, "utf-8");
      const claudeConfig = JSON.parse(raw);

      let localConfig: any = {};
      if (fs.existsSync(claudeLocalSettingsPath)) {
        const localRaw = fs.readFileSync(claudeLocalSettingsPath, "utf-8");
        localConfig = JSON.parse(localRaw);
      }

      const env = { ...claudeConfig.env, ...localConfig.env };

      if (env.ANTHROPIC_BASE_URL) {
        this.settings.baseUrl = env.ANTHROPIC_BASE_URL.replace(/\/$/, "");
      }
      if (env.ANTHROPIC_AUTH_TOKEN) {
        this.settings.apiKey = env.ANTHROPIC_AUTH_TOKEN;
      }
      if (env.ANTHROPIC_MODEL) {
        this.settings.model = env.ANTHROPIC_MODEL;
      } else if (env.ANTHROPIC_DEFAULT_SONNET_MODEL) {
        this.settings.model = env.ANTHROPIC_DEFAULT_SONNET_MODEL;
      }

      this.settings.claudeConfigFound = true;
      await this.persistData();

      new Notice("Claude Code 配置已自动加载");
    } catch (err) {
      console.error("[ClaudeCode] Failed to load Claude Code config:", err);
      this.settings.claudeConfigFound = false;
    }
  }

  // ── Conversation management ──────────────────────────────────

  private getActiveConversation(): ConversationData | null {
    return this.conversations.find(c => c.id === this.activeConversationId) || null;
  }

  private async saveConversation(conv: { messages: any[]; title?: string }): Promise<void> {
    const existing = this.conversations.find(c => c.id === this.activeConversationId);
    if (existing) {
      existing.messages = conv.messages;
      if (conv.title) existing.title = conv.title;
      existing.updatedAt = Date.now();
    }
    await this.persistData();
  }

  async switchConversation(id: string): Promise<void> {
    this.activeConversationId = id;
    await this.persistData();

    // Refresh the view
    const view = this.getChatView();
    if (view) {
      const conv = this.getActiveConversation();
      view.loadConversation(conv ? conv.messages : []);
    }
  }

  createConversationInternal(): ConversationData {
    const conv: ConversationData = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      title: "New Chat",
      messages: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    this.conversations.unshift(conv);
    return conv;
  }

  async createConversation(): Promise<string> {
    const conv = this.createConversationInternal();
    this.activeConversationId = conv.id;
    await this.persistData();
    return conv.id;
  }

  async deleteConversation(id: string): Promise<void> {
    this.conversations = this.conversations.filter(c => c.id !== id);
    if (this.activeConversationId === id) {
      if (this.conversations.length > 0) {
        this.activeConversationId = this.conversations[0].id;
      } else {
        const conv = this.createConversationInternal();
        this.activeConversationId = conv.id;
      }
    }
    await this.persistData();

    const view = this.getChatView();
    if (view) {
      const conv = this.getActiveConversation();
      view.loadConversation(conv ? conv.messages : []);
    }
  }

  private async persistData(): Promise<void> {
    const data: PluginData = {
      settings: this.settings,
      conversations: this.conversations,
      activeConversationId: this.activeConversationId,
    };
    await this.saveData(data);
  }

  // ── View helpers ─────────────────────────────────────────────

  async activateView(): Promise<void> {
    const { workspace } = this.app;
    const leaves = workspace.getLeavesOfType(VIEW_TYPE_CLAUDE_CHAT);
    let leaf = leaves.length > 0 ? leaves[0] : null;

    if (!leaf) {
      leaf = workspace.getRightLeaf(false);
      if (leaf) {
        await leaf.setViewState({
          type: VIEW_TYPE_CLAUDE_CHAT,
          active: true,
        });
      }
    }

    if (leaf) {
      workspace.revealLeaf(leaf);
    }
  }

  private getChatView(): ChatView | null {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_CLAUDE_CHAT);
    if (leaves.length > 0) {
      return leaves[0].view as ChatView;
    }
    return null;
  }

  private handleAutoInclude(): void {
    const view = this.getChatView();
    if (view) {
      const ctxManager = (view as any).contextManager;
      if (ctxManager) {
        const file = ctxManager.getActiveFile();
        if (file) {
          ctxManager.addFile(file).then(() => {
            (view as any).renderContextBar();
          });
        }
      }
    }
  }
}
