import {
  ItemView,
  WorkspaceLeaf,
  MarkdownRenderer,
  Component,
  TFile,
  Notice,
  setIcon,
} from "obsidian";
import { ChatMessage, ClaudeApiClient } from "../api";
import { ContextManager } from "../context";
import { ClaudeSettings } from "../settings";

export const VIEW_TYPE_CLAUDE_CHAT = "claude-code-sidebar-chat";

interface DisplayMessage {
  id: string;
  role: "user" | "assistant" | "error" | "system";
  content: string;
  timestamp: number;
  streaming: boolean;
}

interface ConvSummary {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messageCount: number;
}

function generateId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

// ── Edit Block Parser ─────────────────────────────────────────

interface EditBlock {
  filePath: string;
  content: string;
}

function parseEditBlocks(content: string): { cleanContent: string; edits: EditBlock[] } {
  const edits: EditBlock[] = [];
  const regex = /```(?:markdown|edit):([^\n]+)\n([\s\S]*?)```/g;
  let match;

  while ((match = regex.exec(content)) !== null) {
    edits.push({
      filePath: match[1].trim(),
      content: match[2],
    });
  }

  const cleanContent = content.replace(/```(?:markdown|edit):[^\n]+\n[\s\S]*?```/g, "").trim();
  return { cleanContent, edits };
}

// ── View ──────────────────────────────────────────────────────

export class ChatView extends ItemView {
  private messages: DisplayMessage[] = [];
  private messageContainerEl!: HTMLElement;
  private contextBarEl!: HTMLElement;
  private contextDropdownEl!: HTMLElement;
  private inputEl!: HTMLTextAreaElement;
  private sendBtn!: HTMLButtonElement;
  private statusEl!: HTMLElement;
  private headerTitleEl!: HTMLElement;
  private convListEl!: HTMLElement;
  private component!: Component;
  private isStreaming: boolean = false;
  private isDropdownVisible: boolean = false;
  private isConvListVisible: boolean = false;
  private documentClickHandler!: (e: MouseEvent) => void;

  private apiClient!: ClaudeApiClient;
  contextManager!: ContextManager;

  constructor(
    leaf: WorkspaceLeaf,
    private getSettings: () => ClaudeSettings,
    private getApp: () => { vault: any; workspace: any },
    private getConversation: () => any,
    private saveConversation: (conv: { messages: any[]; title?: string }) => Promise<void>,
    private getAllConversations: () => any[],
    private switchConversation: (id: string) => Promise<void>,
    private createNewConversation: () => Promise<string>,
    private deleteTheConversation: (id: string) => Promise<void>
  ) {
    super(leaf);
  }

  getViewType(): string { return VIEW_TYPE_CLAUDE_CHAT; }
  getDisplayText(): string { return "Claude Code"; }
  getIcon(): string { return "message-square"; }

  async onOpen(): Promise<void> {
    this.component = new Component();
    this.component.load();

    const app = this.getApp();
    this.contextManager = new ContextManager(app as any);

    const settings = this.getSettings();
    this.apiClient = new ClaudeApiClient(
      settings.baseUrl, settings.apiKey,
      settings.model, settings.maxTokens, settings.systemPrompt
    );

    this.buildUI();

    // Load existing conversation
    const conv = this.getConversation();
    if (conv && conv.messages) {
      this.messages = conv.messages.map((d: any) => ({
        ...d, id: d.id || generateId(), streaming: false,
      }));
    }
    this.renderAllMessages();
    this.updateHeaderTitle();

    if (settings.autoIncludeCurrentFile) {
      const activeFile = this.contextManager.getActiveFile();
      if (activeFile) {
        await this.contextManager.addFile(activeFile);
        this.renderContextBar();
      }
    }
  }

  async onClose(): Promise<void> {
    this.component.unload();
    this.messages = [];
    if (this.documentClickHandler) {
      document.removeEventListener("click", this.documentClickHandler);
    }
    this.contentEl.empty();
  }

  updateApiConfig(settings: ClaudeSettings): void {
    this.apiClient.updateConfig(
      settings.baseUrl, settings.apiKey,
      settings.model, settings.maxTokens, settings.systemPrompt
    );
  }

  loadConversation(messages: any[]): void {
    this.messages = (messages || []).map((d: any) => ({
      ...d, id: d.id || generateId(), streaming: false,
    }));
    this.contextManager.clearContext();
    this.renderAllMessages();
    this.renderContextBar();
    this.updateHeaderTitle();
  }

  // ── UI Construction ──────────────────────────────────────────

  private buildUI(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("claude-chat-container");

    // Header
    const header = contentEl.createDiv("claude-chat-header");

    // Conversation selector (clickable title)
    this.headerTitleEl = header.createEl("button", {
      cls: "claude-chat-header-title",
      text: "Claude Code",
    });
    this.headerTitleEl.addEventListener("click", () => this.toggleConvList());

    const headerActions = header.createDiv("claude-chat-header-actions");

    const newBtn = headerActions.createEl("button", {
      text: "+ New",
      cls: "claude-chat-new-btn",
    });
    newBtn.addEventListener("click", async () => {
      await this.createNewConversation();
      this.messages = [];
      this.contextManager.clearContext();
      this.renderAllMessages();
      this.renderContextBar();
      this.updateHeaderTitle();
    });

    const clearBtn = headerActions.createEl("button", {
      text: "Clear",
      cls: "claude-chat-clear-btn",
    });
    clearBtn.addEventListener("click", () => this.clearCurrentConversation());

    // Conversation list dropdown
    this.convListEl = contentEl.createDiv("claude-chat-conv-list");
    this.convListEl.style.display = "none";

    // Status
    this.statusEl = contentEl.createDiv("claude-chat-status");

    // Messages
    this.messageContainerEl = contentEl.createDiv("claude-chat-messages");

    // Context bar
    this.contextBarEl = contentEl.createDiv("claude-chat-context-bar");
    this.contextDropdownEl = this.contextBarEl.createDiv("claude-chat-context-dropdown");
    this.contextDropdownEl.style.display = "none";
    this.renderContextBar();

    // Input area
    const inputArea = contentEl.createDiv("claude-chat-input-area");
    this.inputEl = inputArea.createEl("textarea", {
      cls: "claude-chat-textarea",
      attr: { placeholder: "Ask Claude... (@ to add files, Enter to send)" },
    });
    this.sendBtn = inputArea.createEl("button", {
      text: "Send",
      cls: "claude-chat-send-btn",
    });

    // Events
    this.sendBtn.addEventListener("click", () => this.handleSend());
    this.inputEl.addEventListener("keydown", (e: KeyboardEvent) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        this.handleSend();
      }
    });
    this.inputEl.addEventListener("input", () => this.handleInput());
    this.documentClickHandler = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!this.convListEl.contains(target) && target !== this.headerTitleEl) {
        this.hideConvList();
      }
      if (!this.contextDropdownEl.contains(target) && target !== this.inputEl && !this.contextBarEl.contains(target)) {
        this.hideDropdown();
      }
    };
    document.addEventListener("click", this.documentClickHandler);
  }

  // ── Conversation List ────────────────────────────────────────

  private toggleConvList(): void {
    if (this.isConvListVisible) { this.hideConvList(); return; }
    this.showConvList();
  }

  private showConvList(): void {
    this.isConvListVisible = true;
    this.convListEl.empty();
    this.convListEl.style.display = "block";

    const convs = this.getAllConversations();
    for (const c of convs) {
      const item = this.convListEl.createDiv("claude-chat-conv-item");
      if (c.id === this.getConversation()?.id) {
        item.addClass("claude-chat-conv-item-active");
      }

      const info = item.createDiv("claude-chat-conv-item-info");
      info.createSpan({ text: c.title || "Untitled", cls: "claude-chat-conv-item-title" });
      info.createSpan({
        text: new Date(c.updatedAt).toLocaleString(),
        cls: "claude-chat-conv-item-date",
      });

      item.addEventListener("click", async () => {
        if (c.id !== this.getConversation()?.id) {
          await this.saveCurrentConversation();
          await this.switchConversation(c.id);
        }
        this.hideConvList();
      });

      // Delete button
      const delBtn = item.createEl("button", { cls: "claude-chat-conv-delete-btn" });
      setIcon(delBtn, "x");
      delBtn.addEventListener("click", async (e) => {
        e.stopPropagation();
        await this.deleteTheConversation(c.id);
        this.messages = [];
        this.renderAllMessages();
        this.updateHeaderTitle();
        this.showConvList(); // refresh list
      });
    }
  }

  private hideConvList(): void {
    this.isConvListVisible = false;
    this.convListEl.style.display = "none";
  }

  private updateHeaderTitle(): void {
    const conv = this.getConversation();
    this.headerTitleEl.setText(conv?.title || "Claude Code");
  }

  // ── Context Bar ──────────────────────────────────────────────

  renderContextBar(): void {
    this.contextBarEl.empty();
    const ctxFiles = this.contextManager.getActiveContext();

    if (ctxFiles.length > 0) {
      this.statusEl.setText(`${ctxFiles.length} file(s) in context`);
    } else {
      this.statusEl.setText("");
    }

    for (const cf of ctxFiles) {
      const chip = this.contextBarEl.createDiv("claude-chat-context-chip");
      chip.createSpan({ text: cf.displayName, cls: "claude-chat-context-chip-name" });
      const removeBtn = chip.createSpan({ text: "x", cls: "claude-chat-context-chip-remove" });
      removeBtn.addEventListener("click", () => {
        this.contextManager.removeFile(cf.file.path);
        this.renderContextBar();
      });
    }

    const addBtn = this.contextBarEl.createEl("button", {
      text: "+ Add File",
      cls: "claude-chat-context-add-btn",
    });
    addBtn.addEventListener("click", () => this.toggleDropdown());

    // Re-attach dropdown (removed by empty() above)
    this.contextBarEl.appendChild(this.contextDropdownEl);
  }

  // ── File Dropdown ────────────────────────────────────────────

  private toggleDropdown(): void {
    if (this.isDropdownVisible) { this.hideDropdown(); return; }
    this.showDropdown("");
  }

  private showDropdown(filter: string): void {
    this.isDropdownVisible = true;
    this.contextDropdownEl.empty();
    this.contextDropdownEl.style.display = "block";

    const files = this.contextManager.searchFiles(filter, 15);
    if (files.length === 0) {
      this.contextDropdownEl.createDiv({
        text: "No matching files", cls: "claude-chat-context-dropdown-empty",
      });
      return;
    }

    for (const file of files) {
      const item = this.contextDropdownEl.createDiv("claude-chat-context-dropdown-item");
      item.createSpan({ text: file.path });
      item.addEventListener("click", async () => {
        await this.contextManager.addFile(file);
        this.renderContextBar();
        this.hideDropdown();
      });
    }
  }

  private hideDropdown(): void {
    this.isDropdownVisible = false;
    this.contextDropdownEl.style.display = "none";
  }

  // ── Input Handling ───────────────────────────────────────────

  private handleInput(): void {
    const value = this.inputEl.value;
    const atIndex = value.lastIndexOf("@");
    if (atIndex >= 0 && (atIndex === 0 || value[atIndex - 1] === " ")) {
      this.showDropdown(value.slice(atIndex + 1));
      return;
    }
    if (this.isDropdownVisible) this.hideDropdown();
  }

  // ── Send Message ─────────────────────────────────────────────

  private async handleSend(): Promise<void> {
    if (this.isStreaming) return;

    const text = this.inputEl.value.trim();
    if (!text) return;

    const cleanText = text.replace(/\B@\S+/g, "").trim();
    if (!cleanText) return;

    this.inputEl.value = "";
    this.hideDropdown();

    const settings = this.getSettings();
    if (!settings.apiKey) {
      this.addMessage("error", "请先在设置中配置 API Key。", false);
      return;
    }

    this.addMessage("user", cleanText, false);

    // Auto-title: use first message
    const conv = this.getConversation();
    if (conv && (!conv.title || conv.title === "New Chat") && this.messages.filter(m => m.role === "user").length <= 1) {
      await this.saveConversation({
        messages: this.messages.filter(m => !m.streaming),
        title: cleanText.slice(0, 50),
      });
      this.updateHeaderTitle();
    }

    const contextString = this.contextManager.buildContextString();

    const apiMessages: ChatMessage[] = [];
    for (const msg of this.messages) {
      if (msg.role === "user" || msg.role === "assistant") {
        apiMessages.push({ role: msg.role, content: msg.content });
      }
    }
    apiMessages.push({ role: "user", content: cleanText });

    this.setStreaming(true);
    const assistantId = generateId();

    const streamingMsg: DisplayMessage = {
      id: assistantId, role: "assistant", content: "",
      timestamp: Date.now(), streaming: true,
    };
    this.messages.push(streamingMsg);
    this.renderAllMessages();

    try {
      let fullContent = "";

      if (settings.enableStreaming) {
        const streamResult = await this.apiClient.sendMessage(
          apiMessages, contextString,
          (chunk, done) => {
            fullContent += chunk;
            const msg = this.messages.find((m) => m.id === assistantId);
            if (msg) {
              msg.content = fullContent;
              msg.streaming = !done;
              if (done) msg.timestamp = Date.now();
            }
            this.renderAllMessages();
          },
          true
        );
        if (!fullContent) fullContent = streamResult;
      } else {
        fullContent = await this.apiClient.sendMessage(
          apiMessages, contextString, undefined, false
        );
      }

      const msg = this.messages.find((m) => m.id === assistantId);
      if (msg) {
        msg.content = fullContent || "(No response)";
        msg.streaming = false;
      }
    } catch (err: any) {
      console.error("[ClaudeCode] Send error:", err);
      const msgIndex = this.messages.findIndex((m) => m.id === assistantId);
      if (msgIndex >= 0) this.messages.splice(msgIndex, 1);
      const errorText = err?.message || (err?.status ? `请求失败 (HTTP ${err.status})` : null)
        || err?.toString() || "请求失败，请检查网络连接。";
      this.addMessage("error", errorText, false);
    }

    this.setStreaming(false);
    this.saveCurrentConversation();
    this.renderAllMessages();
  }

  private async saveCurrentConversation(): Promise<void> {
    await this.saveConversation({
      messages: this.messages.filter(m => !m.streaming),
    });
  }

  // ── Streaming State ──────────────────────────────────────────

  private setStreaming(streaming: boolean): void {
    this.isStreaming = streaming;
    if (streaming) {
      this.sendBtn.setText("Stop");
      this.sendBtn.addClass("claude-chat-send-btn-stop");
      this.statusEl.setText("Thinking...");
      this.inputEl.disabled = true;
    } else {
      this.sendBtn.setText("Send");
      this.sendBtn.removeClass("claude-chat-send-btn-stop");
      this.inputEl.disabled = false;
      this.inputEl.focus();
    }
  }

  // ── Messages ─────────────────────────────────────────────────

  private addMessage(role: "user" | "assistant" | "error" | "system", content: string, streaming: boolean): void {
    this.messages.push({
      id: generateId(), role, content,
      timestamp: Date.now(), streaming,
    });
    this.renderAllMessages();
  }

  private renderAllMessages(): void {
    this.messageContainerEl.empty();

    if (this.messages.length === 0) {
      const welcome = this.messageContainerEl.createDiv("claude-chat-welcome");
      welcome.createEl("h3", { text: "Claude Code" });
      welcome.createEl("p", {
        text: "Ask Claude anything about your notes. Use @ to add vault files as context.",
      });
      const tips = welcome.createEl("div", { cls: "claude-chat-welcome-tips" });
      const examples = [
        "Summarize the current file",
        "Help me improve this note",
        "Create a new note about...",
      ];
      for (const ex of examples) {
        const tipEl = tips.createEl("button", { text: ex, cls: "claude-chat-tip-btn" });
        tipEl.addEventListener("click", () => {
          this.inputEl.value = ex;
          this.inputEl.focus();
        });
      }
    }

    for (const msg of this.messages) {
      const row = this.messageContainerEl.createDiv(
        `claude-chat-message claude-chat-message-${msg.role}`
      );
      if (msg.streaming) row.addClass("claude-chat-message-streaming");

      const contentEl = row.createDiv("claude-chat-message-content");

      if (msg.role === "user") {
        contentEl.setText(msg.content);
      } else if (msg.role === "error") {
        contentEl.setText(msg.content);
      } else {
        const app = this.getApp();
        const rawContent = msg.content || (msg.streaming ? "..." : "");
        const { cleanContent, edits } = parseEditBlocks(rawContent);

        MarkdownRenderer.render(app as any, cleanContent, contentEl, "", this.component);

        // Edit blocks: show Apply buttons
        if (!msg.streaming && edits.length > 0) {
          const editSection = contentEl.createDiv("claude-chat-edit-section");
          for (const edit of edits) {
            const editRow = editSection.createDiv("claude-chat-edit-row");
            editRow.createSpan({ text: `Edit: ${edit.filePath}`, cls: "claude-chat-edit-path" });
            const applyBtn = editRow.createEl("button", { text: "Apply", cls: "claude-chat-apply-btn" });
            applyBtn.addEventListener("click", async () => {
              await this.applyEdit(edit.filePath, edit.content);
            });
          }
        }
      }
    }

    this.scrollToBottom();
  }

  private scrollToBottom(): void {
    requestAnimationFrame(() => {
      this.messageContainerEl.scrollTop = this.messageContainerEl.scrollHeight;
    });
  }

  private clearCurrentConversation(): void {
    this.messages = [];
    this.contextManager.clearContext();
    this.renderContextBar();
    this.renderAllMessages();
    this.saveCurrentConversation();
    this.updateHeaderTitle();
  }

  // ── Edit Application ──────────────────────────────────────────

  private async applyEdit(filePath: string, content: string): Promise<void> {
    const app = this.getApp() as any;
    const file = app.vault.getAbstractFileByPath(filePath);

    if (!file || !(file instanceof TFile)) {
      try {
        await app.vault.create(filePath, content);
        new Notice(`File created: ${filePath}`);
        return;
      } catch (e: any) {
        new Notice(`Failed: ${e.message}`);
        return;
      }
    }

    try {
      await app.vault.modify(file, content);
      new Notice(`File saved: ${filePath}`);
    } catch (e: any) {
      new Notice(`Failed: ${e.message}`);
    }
  }
}
