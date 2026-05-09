export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface StreamCallback {
  (chunk: string, done: boolean): void;
}

export interface ApiError {
  status: number;
  message: string;
  type: string;
}

function getErrorMessage(status: number, errorBody: any): string {
  const apiErrorType = errorBody?.error?.type || "";
  const apiErrorMessage = errorBody?.error?.message || "";

  if (status === 401 || apiErrorType === "authentication_error") {
    return "API Key 无效，请检查设置。";
  }
  if (status === 403 || apiErrorType === "permission_error") {
    return "API Key 没有权限。";
  }
  if (status === 429 || apiErrorType === "rate_limit_error") {
    return "请求过于频繁，请稍后再试。";
  }
  if (status === 529 || apiErrorType === "overloaded_error") {
    return "服务当前过载，请稍后重试。";
  }
  if (apiErrorMessage) {
    return `API 错误: ${apiErrorMessage}`;
  }
  if (status >= 500) {
    return "服务器错误，请稍后重试。";
  }
  if (status >= 400) {
    return `请求错误 (HTTP ${status})，请检查消息格式。`;
  }
  return `未知错误 (HTTP ${status})`;
}

export class ClaudeApiClient {
  private baseUrl: string;
  private apiKey: string;
  private model: string;
  private maxTokens: number;
  private systemPrompt: string;

  constructor(
    baseUrl: string,
    apiKey: string,
    model: string,
    maxTokens: number,
    systemPrompt: string
  ) {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.model = model;
    this.maxTokens = maxTokens;
    this.systemPrompt = systemPrompt;
  }

  updateConfig(
    baseUrl: string,
    apiKey: string,
    model: string,
    maxTokens: number,
    systemPrompt: string
  ): void {
    this.baseUrl = baseUrl;
    this.apiKey = apiKey;
    this.model = model;
    this.maxTokens = maxTokens;
    this.systemPrompt = systemPrompt;
  }

  private get apiUrl(): string {
    return this.baseUrl.replace(/\/$/, "") + "/v1/messages";
  }

  async sendMessage(
    messages: ChatMessage[],
    contextString: string,
    onChunk?: StreamCallback,
    enableStreaming?: boolean
  ): Promise<string> {
    const systemBlocks: any[] = [
      {
        type: "text",
        text: this.systemPrompt,
      },
    ];

    if (contextString) {
      systemBlocks.push({
        type: "text",
        text: contextString,
      });
    }

    if (enableStreaming && onChunk && this.isDesktop()) {
      try {
        await this.streamViaHttps(systemBlocks, messages, onChunk);
        return "";
      } catch (err) {
        console.warn("[ClaudeCode] Streaming failed, falling back to non-streaming:", err);
      }
    }

    return await this.sendViaRequestUrl(systemBlocks, messages);
  }

  private isDesktop(): boolean {
    try {
      const { Platform } = require("obsidian");
      return Platform.isDesktop;
    } catch {
      return false;
    }
  }

  private async streamViaHttps(
    systemBlocks: any[],
    messages: ChatMessage[],
    onChunk: StreamCallback
  ): Promise<void> {
    const https = require("https");

    const body = JSON.stringify({
      model: this.model,
      max_tokens: this.maxTokens,
      system: systemBlocks,
      messages: messages.map((m) => ({ role: m.role, content: m.content })),
      stream: true,
    });

    console.log("[ClaudeCode] Starting stream to:", this.apiUrl, "model:", this.model);

    const url = new (require("url")).URL(this.apiUrl);

    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          hostname: url.hostname,
          port: url.port || 443,
          path: url.pathname,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
        },
        (res: any) => {
          console.log("[ClaudeCode] Stream response status:", res.statusCode);

          if (res.statusCode && res.statusCode >= 400) {
            let errorData = "";
            res.on("data", (chunk: Buffer) => {
              errorData += chunk.toString("utf-8");
            });
            res.on("end", () => {
              let parsed: any = {};
              try {
                parsed = JSON.parse(errorData);
              } catch {}
              console.error("[ClaudeCode] Stream error:", res.statusCode, parsed);
              reject({
                status: res.statusCode,
                message: getErrorMessage(res.statusCode, parsed),
                type: "api_error",
              });
            });
            return;
          }

          let buffer = "";
          res.on("data", (chunk: Buffer) => {
            buffer += chunk.toString("utf-8");
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const line of lines) {
              if (!line.startsWith("data: ")) continue;
              const jsonStr = line.slice(6).trim();
              if (!jsonStr) continue;

              try {
                const event = JSON.parse(jsonStr);
                if (
                  event.type === "content_block_delta" &&
                  event.delta?.type === "text_delta"
                ) {
                  onChunk(event.delta.text, false);
                }
                if (event.type === "message_stop") {
                  onChunk("", true);
                }
                if (event.type === "error") {
                  reject({
                    status: 0,
                    message: event.error?.message || "Stream error",
                    type: "api_error",
                  });
                }
              } catch {
                // skip partial JSON
              }
            }
          });

          res.on("end", () => {
            onChunk("", true);
            resolve();
          });

          res.on("error", (err: Error) => {
            reject({
              status: 0,
              message: `Network error: ${err.message}`,
              type: "network_error",
            });
          });
        }
      );

      req.on("error", (err: Error) => {
        reject({
          status: 0,
          message: `Network error: ${err.message}`,
          type: "network_error",
        });
      });

      req.write(body);
      req.end();
    });
  }

  private async sendViaRequestUrl(
    systemBlocks: any[],
    messages: ChatMessage[]
  ): Promise<string> {
    const { requestUrl } = require("obsidian");

    console.log("[ClaudeCode] Sending request to:", this.apiUrl, "model:", this.model);

    const response = await requestUrl({
      url: this.apiUrl,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: this.model,
        max_tokens: this.maxTokens,
        system: systemBlocks,
        messages: messages.map((m) => ({ role: m.role, content: m.content })),
        stream: false,
      }),
      throw: false,
    });

    console.log("[ClaudeCode] Response status:", response.status);

    if (response.status < 200 || response.status >= 300) {
      let errorBody: any = {};
      try {
        errorBody = typeof response.json === "object" ? response.json : JSON.parse(response.text || "{}");
      } catch {}
      console.error("[ClaudeCode] API error:", response.status, JSON.stringify(errorBody).substring(0, 500));
      throw {
        status: response.status,
        message: getErrorMessage(response.status, errorBody),
        type: "api_error",
      };
    }

    const data = response.json;
    if (!data || !data.content) {
      console.error("[ClaudeCode] Unexpected response:", JSON.stringify(response).substring(0, 300));
      throw {
        status: response.status,
        message: "响应格式异常，请稍后重试。",
        type: "parse_error",
      };
    }

    return data.content
      .filter((block: any) => block.type === "text")
      .map((block: any) => block.text)
      .join("\n");
  }
}
