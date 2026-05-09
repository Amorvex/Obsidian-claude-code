import { App, TFile } from "obsidian";

export interface ContextFile {
  file: TFile;
  displayName: string;
  content: string;
  addedAt: number;
}

export class ContextManager {
  private activeContext: ContextFile[] = [];
  private app: App;
  private maxContextChars: number = 80000;

  constructor(app: App) {
    this.app = app;
  }

  getMarkdownFiles(): TFile[] {
    return this.app.vault.getMarkdownFiles();
  }

  async addFileByPath(filePath: string): Promise<boolean> {
    const file = this.app.vault.getAbstractFileByPath(filePath);
    if (!(file instanceof TFile) || file.extension !== "md") {
      return false;
    }
    if (this.activeContext.some((cf) => cf.file.path === file.path)) {
      return true;
    }
    const content = await this.app.vault.cachedRead(file);
    this.activeContext.push({
      file,
      displayName: file.path,
      content,
      addedAt: Date.now(),
    });
    return true;
  }

  async addFile(file: TFile): Promise<boolean> {
    if (this.activeContext.some((cf) => cf.file.path === file.path)) {
      return true;
    }
    const content = await this.app.vault.cachedRead(file);
    this.activeContext.push({
      file,
      displayName: file.path,
      content,
      addedAt: Date.now(),
    });
    return true;
  }

  removeFile(filePath: string): void {
    this.activeContext = this.activeContext.filter(
      (cf) => cf.file.path !== filePath
    );
  }

  getActiveContext(): ContextFile[] {
    return [...this.activeContext];
  }

  clearContext(): void {
    this.activeContext = [];
  }

  buildContextString(): string {
    if (this.activeContext.length === 0) return "";

    const sections = this.activeContext.map(
      (cf) =>
        `<file path="${cf.displayName}">\n${cf.content}\n</file>`
    );

    const full = `The following files from the user's vault are provided as context:\n\n${sections.join("\n\n")}`;

    if (full.length > this.maxContextChars) {
      return full.substring(0, this.maxContextChars) + "\n\n[Context truncated due to length]";
    }

    return full;
  }

  getTotalContextChars(): number {
    return this.activeContext.reduce((sum, cf) => sum + cf.content.length, 0);
  }

  isOverLimit(): boolean {
    return this.getTotalContextChars() > this.maxContextChars;
  }

  searchFiles(query: string, limit: number = 15): TFile[] {
    const files = this.app.vault.getMarkdownFiles();
    if (!query) {
      // Return recently modified files when no query
      return files.sort((a, b) => b.stat.mtime - a.stat.mtime).slice(0, limit);
    }
    const lower = query.toLowerCase();
    return files
      .filter((file) => file.path.toLowerCase().includes(lower))
      .slice(0, limit);
  }

  getActiveFile(): TFile | null {
    return this.app.workspace.getActiveFile();
  }
}
