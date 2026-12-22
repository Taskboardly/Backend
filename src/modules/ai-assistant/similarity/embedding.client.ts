import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { LlmApiError } from '../llm/llm-api-error';

/** Số đoạn văn bản tối đa mỗi request /embeddings. */
const BATCH_SIZE = 100;

/**
 * Gọi endpoint `/embeddings` chuẩn OpenAI (Gemini, OpenAI, Voyage… đều có).
 * Claude không có API embedding riêng nên cấu hình tách khỏi AI_PROVIDER.
 */
@Injectable()
export class EmbeddingClient {
  private readonly logger = new Logger(EmbeddingClient.name);

  constructor(private readonly config: ConfigService) {}

  isConfigured(): boolean {
    return !!this.apiKey() && !!this.baseUrl();
  }

  get model(): string {
    return (
      this.config.get<string>('ai.embeddingModel') ?? 'gemini-embedding-001'
    );
  }

  async embed(texts: string[], signal?: AbortSignal): Promise<number[][]> {
    const vectors: number[][] = [];
    for (let start = 0; start < texts.length; start += BATCH_SIZE) {
      const batch = texts.slice(start, start + BATCH_SIZE);
      const response = await fetch(`${this.baseUrl()}/embeddings`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${this.apiKey()}`,
        },
        body: JSON.stringify({ model: this.model, input: batch }),
        signal,
      });
      if (!response.ok) {
        const text = (await response.text()).slice(0, 300);
        this.logger.warn(`Embedding API ${response.status}: ${text}`);
        throw new LlmApiError(response.status, text);
      }
      const body = (await response.json()) as {
        data?: Array<{ embedding: number[]; index?: number }>;
      };
      const data = [...(body.data ?? [])].sort(
        (a, b) => (a.index ?? 0) - (b.index ?? 0),
      );
      if (data.length !== batch.length) {
        throw new Error(
          `Embedding API returned ${data.length} vectors for ${batch.length} inputs.`,
        );
      }
      vectors.push(...data.map((item) => item.embedding));
    }
    return vectors;
  }

  private apiKey(): string | undefined {
    return this.config.get<string>('ai.embeddingApiKey');
  }

  private baseUrl(): string | undefined {
    return this.config.get<string>('ai.embeddingBaseUrl')?.replace(/\/+$/, '');
  }
}
