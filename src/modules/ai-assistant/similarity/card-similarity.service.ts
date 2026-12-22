import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '@database/prisma/prisma.service';
import { EmbeddingClient } from './embedding.client';
import { cosine, lexicalScores } from './lexical';

/** Mỗi lượt chỉ tính bù tối đa ngần này card chưa có embedding (giữ độ trễ thấp). */
const MAX_EMBED_PER_CALL = 300;
const DESCRIPTION_CHARS = 1000;
/** Trộn điểm: ngữ nghĩa là chính, từ khoá giúp khớp mã/tên riêng. */
const SEMANTIC_WEIGHT = 0.8;

/**
 * Ngưỡng "có thể trùng". Đo trên board demo với gemini-embedding-001: card
 * trùng ý 0.78–0.87 (kể cả hỏi tiếng Anh, card tiếng Việt), liên quan nhưng
 * khác việc 0.68–0.775, không liên quan < 0.69.
 */
export const DUPLICATE_THRESHOLD = { semantic: 0.78, lexical: 0.45 } as const;

export type SimilarityMethod = 'semantic' | 'lexical';

export type SimilarCard = {
  cardId: number;
  score: number;
  semantic: number | null;
  lexical: number;
};

export type SimilaritySearch = {
  method: SimilarityMethod;
  results: SimilarCard[];
};

type BoardCard = {
  id: number;
  title: string;
  description: string | null;
  columnId: number;
};

const embeddingText = (title: string, description?: string | null) =>
  `${title}\n\n${(description ?? '').slice(0, DESCRIPTION_CHARS)}`.trim();

@Injectable()
export class CardSimilarityService {
  private readonly logger = new Logger(CardSimilarityService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingClient,
  ) {}

  get semanticEnabled(): boolean {
    return this.embeddings.isConfigured();
  }

  /**
   * Xếp hạng card của board theo độ giống `query`. Có embedding thì chấm
   * ngữ nghĩa (cosine) trộn từ khoá; lỗi embedding / chưa cấu hình thì chỉ
   * dùng từ khoá, không làm hỏng tính năng.
   */
  async search(
    boardId: number,
    query: { title: string; description?: string | null },
    options: {
      limit?: number;
      excludeCardIds?: number[];
      columnIdsToSkip?: number[];
      signal?: AbortSignal;
    } = {},
  ): Promise<SimilaritySearch> {
    const skip = new Set(options.excludeCardIds ?? []);
    const skipColumns = new Set(options.columnIdsToSkip ?? []);
    const cards = (
      await this.prisma.card.findMany({
        where: { boardId, deletedAt: null },
        take: 5000,
        select: { id: true, title: true, description: true, columnId: true },
      })
    ).filter((card) => !skip.has(card.id) && !skipColumns.has(card.columnId));

    const lexical = lexicalScores(
      { title: query.title, body: query.description },
      cards.map((card) => ({
        id: card.id,
        title: card.title,
        body: card.description,
      })),
    );

    let semantic: Map<number, number> | null = null;
    if (this.semanticEnabled && cards.length > 0) {
      try {
        semantic = await this.semanticScores(
          boardId,
          cards,
          query,
          options.signal,
        );
      } catch (error) {
        this.logger.warn(
          `Semantic search failed, falling back to keywords: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }

    const results = cards
      .map((card): SimilarCard => {
        const lex = lexical.get(card.id) ?? 0;
        const sem = semantic?.get(card.id) ?? null;
        return {
          cardId: card.id,
          lexical: round(lex),
          semantic: sem === null ? null : round(sem),
          score: round(
            sem === null
              ? lex
              : SEMANTIC_WEIGHT * sem + (1 - SEMANTIC_WEIGHT) * lex,
          ),
        };
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, options.limit ?? 10);

    return { method: semantic ? 'semantic' : 'lexical', results };
  }

  /** Card có thể trùng với card sắp tạo (dùng ở form tạo card). */
  async findDuplicates(
    boardId: number,
    query: { title: string; description?: string | null },
    options: { excludeCardIds?: number[]; limit?: number } = {},
  ): Promise<SimilaritySearch> {
    const search = await this.search(boardId, query, {
      excludeCardIds: options.excludeCardIds,
      limit: 10,
    });
    const threshold = DUPLICATE_THRESHOLD[search.method];
    return {
      method: search.method,
      results: search.results
        .filter((item) =>
          search.method === 'semantic'
            ? (item.semantic ?? 0) >= threshold ||
              item.lexical >= DUPLICATE_THRESHOLD.lexical
            : item.lexical >= threshold,
        )
        .slice(0, options.limit ?? 5),
    };
  }

  private async semanticScores(
    boardId: number,
    cards: BoardCard[],
    query: { title: string; description?: string | null },
    signal?: AbortSignal,
  ): Promise<Map<number, number>> {
    const model = this.embeddings.model;
    const vectors = await this.ensureEmbeddings(boardId, cards, model, signal);
    const [queryVector] = await this.embeddings.embed(
      [embeddingText(query.title, query.description)],
      signal,
    );
    const scores = new Map<number, number>();
    for (const [cardId, vector] of vectors) {
      scores.set(cardId, cosine(queryVector, vector));
    }
    return scores;
  }

  /** Tính bù embedding cho card mới / đã sửa nội dung, trả vector của mọi card. */
  private async ensureEmbeddings(
    boardId: number,
    cards: BoardCard[],
    model: string,
    signal?: AbortSignal,
  ): Promise<Map<number, number[]>> {
    const stored = await this.prisma.cardEmbedding.findMany({
      where: { boardId, model, cardId: { in: cards.map((card) => card.id) } },
      select: { cardId: true, contentHash: true, vector: true },
    });
    const byCard = new Map(stored.map((row) => [row.cardId, row]));

    const stale = cards
      .map((card) => {
        const text = embeddingText(card.title, card.description);
        return { card, text, hash: hashOf(model, text) };
      })
      .filter(({ card, hash }) => byCard.get(card.id)?.contentHash !== hash)
      .slice(0, MAX_EMBED_PER_CALL);

    if (stale.length > 0) {
      const vectors = await this.embeddings.embed(
        stale.map((item) => item.text),
        signal,
      );
      await this.prisma.$transaction(
        stale.map((item, index) =>
          this.prisma.cardEmbedding.upsert({
            where: { cardId: item.card.id },
            create: {
              cardId: item.card.id,
              boardId,
              model,
              contentHash: item.hash,
              vector: vectors[index],
            },
            update: {
              boardId,
              model,
              contentHash: item.hash,
              vector: vectors[index],
            },
          }),
        ),
      );
      stale.forEach((item, index) =>
        byCard.set(item.card.id, {
          cardId: item.card.id,
          contentHash: item.hash,
          vector: vectors[index],
        }),
      );
      this.logger.log(`Embedded ${stale.length} card(s) of board ${boardId}`);
    }

    return new Map(
      [...byCard.values()]
        .filter((row) => row.vector.length > 0)
        .map((row) => [row.cardId, row.vector]),
    );
  }
}

const hashOf = (model: string, text: string) =>
  createHash('sha256').update(`${model}\n${text}`).digest('hex');

const round = (value: number) => Math.round(value * 1000) / 1000;
