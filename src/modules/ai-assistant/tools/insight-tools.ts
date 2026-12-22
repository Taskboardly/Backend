import { CommentType } from '@prisma/client';
import { LlmTool } from '../llm/llm-provider.interface';
import { aiCardSelect, toIsoDate } from '../board-context.service';
import { AiCardSummary } from '../ai-stream-event';
import { parseHours } from './read-tools';
import {
  AiToolContext,
  ToolInputError,
  asRecord,
  optionalDate,
  optionalInt,
  priorityLabel,
  resolveMember,
  resolveVersion,
  truncate,
} from './tool-context';

const DAY_MS = 24 * 60 * 60 * 1000;
const MAX_ACTIVITY_DAYS = 31;
const DEFAULT_ACTIVITY_EVENTS = 60;
const MAX_ACTIVITY_EVENTS = 150;
const MAX_HISTORY_ROWS = 3000;
const MAX_CARDS_IN_UI = 20;
/** Card ở cột "đang làm" không đổi gì quá số ngày này thì coi là đứng yên. */
const STALE_AFTER_DAYS = 7;
/** Cửa sổ đo tốc độ hoàn thành (throughput) để dự báo version. */
const THROUGHPUT_WINDOW_DAYS = 14;

const addDays = (isoDate: string, days: number): string =>
  new Date(new Date(isoDate).getTime() + days * DAY_MS)
    .toISOString()
    .slice(0, 10);

const daysBetween = (from: string, to: string): number =>
  Math.round((new Date(to).getTime() - new Date(from).getTime()) / DAY_MS);

export type HistoryChange = {
  field: string;
  from?: string | number | null;
  to?: string | number | null;
  /** Field văn bản dài (mô tả) chỉ ghi là đã sửa, không đưa diff vào prompt. */
  edited?: boolean;
};

/**
 * Comment SYSTEM lưu delta của jsondiffpatch: field ngắn là `[cũ, mới]`, text
 * dài là `[patch, 0, 2]`. Đọc lại thành danh sách thay đổi dễ hiểu cho model.
 */
export const parseHistoryDelta = (content: string): HistoryChange[] => {
  let delta: unknown;
  try {
    delta = JSON.parse(content);
  } catch {
    return [];
  }
  if (typeof delta !== 'object' || delta === null || Array.isArray(delta)) {
    return [];
  }
  return Object.entries(delta as Record<string, unknown>)
    .filter(([key]) => key !== '_t')
    .map(([field, value]): HistoryChange => {
      if (Array.isArray(value) && value.length === 2) {
        return {
          field,
          from: value[0] as HistoryChange['from'],
          to: value[1] as HistoryChange['to'],
        };
      }
      if (Array.isArray(value) && value.length === 1) {
        return { field, from: null, to: value[0] as HistoryChange['to'] };
      }
      return { field, edited: true };
    });
};

const doneTitles = (ctx: AiToolContext): Set<string> =>
  new Set(
    ctx.board.columns
      .filter((column) => column.isDoneLike)
      .map((column) => column.title.toLowerCase()),
  );

const isCompletion = (change: HistoryChange, done: Set<string>): boolean =>
  change.field === 'status' &&
  typeof change.to === 'string' &&
  done.has(change.to.toLowerCase()) &&
  !(typeof change.from === 'string' && done.has(change.from.toLowerCase()));

const loadHistory = (ctx: AiToolContext, from: Date, toExclusive: Date) =>
  ctx.prisma.comment.findMany({
    where: {
      type: CommentType.SYSTEM,
      deletedAt: null,
      createdAt: { gte: from, lt: toExclusive },
      card: { boardId: ctx.boardId, deletedAt: null },
    },
    orderBy: { createdAt: 'desc' },
    take: MAX_HISTORY_ROWS,
    select: {
      createdAt: true,
      content: true,
      userId: true,
      cardId: true,
      card: { select: { cardCode: true, title: true, versionId: true } },
    },
  });

const memberName = (ctx: AiToolContext, userId: number | null) =>
  userId == null
    ? null
    : (ctx.board.members.find((member) => member.userId === userId)
        ?.displayName ?? `user ${userId}`);

const toCardSummaries = async (
  ctx: AiToolContext,
  cardIds: number[],
): Promise<AiCardSummary[]> => {
  if (cardIds.length === 0) {
    return [];
  }
  const cards = await ctx.prisma.card.findMany({
    where: { id: { in: cardIds }, boardId: ctx.boardId, deletedAt: null },
    select: aiCardSelect,
  });
  const order = new Map(cardIds.map((id, index) => [id, index]));
  return cards
    .sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0))
    .map((card) => ctx.boardContext.toCardSummary(card, ctx.board, ctx.today));
};

/* ─── C. Báo cáo hoạt động (standup / tuần) ─── */

export const createGetActivityTool = (ctx: AiToolContext): LlmTool => ({
  name: 'get_activity',
  label: 'Đang đọc lịch sử hoạt động…',
  description:
    'Lịch sử hoạt động của board trong một khoảng ngày: card mới tạo, card hoàn thành (chuyển sang cột done), ' +
    'đổi trạng thái/người làm/hạn, bình luận, tổng hợp theo từng thành viên. Dùng cho "tóm tắt tuần này", ' +
    '"standup hôm qua ai làm gì", "báo cáo tiến độ từ ngày X", "Lan đã làm gì tuần này". ' +
    `Khoảng tối đa ${MAX_ACTIVITY_DAYS} ngày; mặc định 7 ngày gần nhất. Tự tính from/to từ ngày hôm nay.`,
  inputSchema: {
    type: 'object',
    properties: {
      from: { type: 'string', description: 'YYYY-MM-DD, tính cả ngày này.' },
      to: {
        type: 'string',
        description: 'YYYY-MM-DD, tính cả ngày này. Mặc định hôm nay.',
      },
      userId: {
        type: 'integer',
        description: 'Chỉ lấy hoạt động do thành viên này thực hiện.',
      },
      limit: {
        type: 'integer',
        description: `Số sự kiện chi tiết trả về (mặc định ${DEFAULT_ACTIVITY_EVENTS}, tối đa ${MAX_ACTIVITY_EVENTS}). Số liệu tổng hợp luôn tính trên toàn bộ khoảng.`,
      },
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const to = optionalDate(input.to, 'to') ?? ctx.today;
    const from = optionalDate(input.from, 'from') ?? addDays(to, -6);
    if (from > to) {
      throw new ToolInputError('"from" must be before or equal to "to".');
    }
    if (daysBetween(from, to) + 1 > MAX_ACTIVITY_DAYS) {
      throw new ToolInputError(
        `The range is too long (max ${MAX_ACTIVITY_DAYS} days). Narrow it.`,
      );
    }
    const userId = optionalInt(input.userId, 'userId');
    if (userId !== undefined) {
      resolveMember(ctx, userId);
    }
    const limit = Math.min(
      Math.max(optionalInt(input.limit, 'limit') ?? DEFAULT_ACTIVITY_EVENTS, 1),
      MAX_ACTIVITY_EVENTS,
    );

    const start = new Date(from);
    const end = new Date(addDays(to, 1));
    const byActor = (actor: number | null) =>
      userId === undefined || actor === userId;

    const [history, created, comments] = await Promise.all([
      loadHistory(ctx, start, end),
      ctx.prisma.card.findMany({
        where: {
          boardId: ctx.boardId,
          deletedAt: null,
          createdAt: { gte: start, lt: end },
          ...(userId !== undefined ? { createdByUserId: userId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 200,
        select: {
          id: true,
          cardCode: true,
          title: true,
          createdAt: true,
          createdByUserId: true,
        },
      }),
      ctx.prisma.comment.findMany({
        where: {
          type: CommentType.USER,
          deletedAt: null,
          createdAt: { gte: start, lt: end },
          card: { boardId: ctx.boardId, deletedAt: null },
          ...(userId !== undefined ? { userId } : {}),
        },
        orderBy: { createdAt: 'desc' },
        take: 500,
        select: {
          createdAt: true,
          userId: true,
          content: true,
          card: { select: { cardCode: true } },
        },
      }),
    ]);

    const done = doneTitles(ctx);
    type MemberStat = {
      name: string;
      created: number;
      completed: number;
      updates: number;
      comments: number;
    };
    const perMember = new Map<number, MemberStat>();
    const stat = (actor: number) => {
      if (!perMember.has(actor)) {
        perMember.set(actor, {
          name: memberName(ctx, actor) ?? String(actor),
          created: 0,
          completed: 0,
          updates: 0,
          comments: 0,
        });
      }
      return perMember.get(actor)!;
    };

    const completedCardIds: number[] = [];
    const events: Array<Record<string, unknown>> = [];
    for (const row of history) {
      if (!byActor(row.userId)) {
        continue;
      }
      const changes = parseHistoryDelta(row.content);
      if (changes.length === 0) {
        continue;
      }
      const member = stat(row.userId);
      member.updates += 1;
      if (changes.some((change) => isCompletion(change, done))) {
        member.completed += 1;
        if (!completedCardIds.includes(row.cardId)) {
          completedCardIds.push(row.cardId);
        }
      }
      events.push({
        at: row.createdAt.toISOString().slice(0, 16).replace('T', ' '),
        by: member.name,
        card: `${row.card.cardCode} ${row.card.title}`,
        changes: changes.map((change) =>
          change.edited
            ? `${change.field} edited`
            : `${change.field}: ${change.field === 'priority' ? priorityLabel(change.from as number) : (change.from ?? '—')} → ${change.field === 'priority' ? priorityLabel(change.to as number) : (change.to ?? '—')}`,
        ),
      });
    }
    for (const card of created) {
      if (card.createdByUserId != null) {
        stat(card.createdByUserId).created += 1;
      }
    }
    for (const comment of comments) {
      stat(comment.userId).comments += 1;
    }

    const cards = await toCardSummaries(
      ctx,
      completedCardIds.slice(0, MAX_CARDS_IN_UI),
    );

    const content = {
      range: { from, to, days: daysBetween(from, to) + 1 },
      ...(userId !== undefined ? { onlyUser: memberName(ctx, userId) } : {}),
      totals: {
        cardsCreated: created.length,
        cardsCompleted: completedCardIds.length,
        cardUpdates: events.length,
        comments: comments.length,
      },
      perMember: [...perMember.values()].sort(
        (a, b) =>
          b.completed +
          b.updates +
          b.comments -
          (a.completed + a.updates + a.comments),
      ),
      createdCards: created.slice(0, 40).map((card) => ({
        cardCode: card.cardCode,
        title: card.title,
        by: memberName(ctx, card.createdByUserId),
        at: toIsoDate(card.createdAt),
      })),
      recentComments: comments.slice(0, 20).map((comment) => ({
        at: toIsoDate(comment.createdAt),
        by: memberName(ctx, comment.userId),
        card: comment.card.cardCode,
        text: truncate(comment.content, 200),
      })),
      events: events.slice(0, limit),
      ...(events.length > limit
        ? {
            note: `${events.length - limit} older events omitted (totals still count them).`,
          }
        : {}),
      ...(history.length >= MAX_HISTORY_ROWS
        ? { warning: 'History was capped; totals may be incomplete.' }
        : {}),
    };

    return {
      content: JSON.stringify(content),
      summary: `${from} → ${to}: ${completedCardIds.length} xong, ${created.length} mới, ${events.length} cập nhật`,
      events:
        cards.length > 0
          ? [
              {
                type: 'cards' as const,
                items: cards,
                total: completedCardIds.length,
              },
            ]
          : [],
    };
  },
});

/* ─── D. Phân tích rủi ro tiến độ ─── */

export const createAnalyzeRisksTool = (ctx: AiToolContext): LlmTool => ({
  name: 'analyze_risks',
  label: 'Đang phân tích rủi ro…',
  description:
    'Phân tích rủi ro tiến độ của board: từng version (còn bao nhiêu việc, giờ ước tính còn lại, tốc độ hoàn thành ' +
    `${THROUGHPUT_WINDOW_DAYS} ngày gần đây, dự báo có kịp hạn không), khối lượng việc của từng thành viên (ai quá tải), ` +
    `card đứng yên quá ${STALE_AFTER_DAYS} ngày, card ưu tiên cao chưa giao, card quá hạn. ` +
    'Dùng cho "dự án có rủi ro gì", "version X có kịp không", "ai đang quá tải", "nên ưu tiên gì tuần này". ' +
    'Giải thích kết quả bằng lời và nêu rõ đây là ước lượng dựa trên dữ liệu.',
  inputSchema: {
    type: 'object',
    properties: {
      versionId: {
        type: 'integer',
        description: 'Chỉ phân tích một version (id trong board context).',
      },
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const versionId = optionalInt(input.versionId, 'versionId');
    if (versionId !== undefined) {
      resolveVersion(ctx, versionId);
    }

    const doneIds = new Set(ctx.boardContext.doneColumnIds(ctx.board));
    const firstColumnId = ctx.board.columns[0]?.id;
    const cards = await ctx.prisma.card.findMany({
      where: {
        boardId: ctx.boardId,
        deletedAt: null,
        ...(versionId !== undefined ? { versionId } : {}),
      },
      take: 5000,
      select: {
        id: true,
        cardCode: true,
        title: true,
        columnId: true,
        priority: true,
        assigneeUserId: true,
        versionId: true,
        dueDate: true,
        estimatedHours: true,
        updatedAt: true,
      },
    });

    const windowStart = addDays(ctx.today, -THROUGHPUT_WINDOW_DAYS);
    const history = await loadHistory(
      ctx,
      new Date(windowStart),
      new Date(addDays(ctx.today, 1)),
    );
    const done = doneTitles(ctx);
    const completedInWindow = new Map<number, number | null>();
    for (const row of history) {
      if (parseHistoryDelta(row.content).some((c) => isCompletion(c, done))) {
        completedInWindow.set(row.cardId, row.card.versionId);
      }
    }

    const open = cards.filter((card) => !doneIds.has(card.columnId));
    const isOverdue = (card: (typeof cards)[number]) =>
      !!card.dueDate && toIsoDate(card.dueDate)! < ctx.today;

    // Version
    const versions = ctx.board.versions
      .filter((version) => versionId === undefined || version.id === versionId)
      .map((version) => {
        const inVersion = cards.filter((card) => card.versionId === version.id);
        const remaining = inVersion.filter(
          (card) => !doneIds.has(card.columnId),
        );
        const remainingHours = remaining.reduce(
          (sum, card) => sum + parseHours(card.estimatedHours),
          0,
        );
        const throughput = [...completedInWindow.values()].filter(
          (id) => id === version.id,
        ).length;
        const perDay = throughput / THROUGHPUT_WINDOW_DAYS;
        const daysLeft = version.endDate
          ? daysBetween(ctx.today, version.endDate)
          : null;
        const projectedDays =
          remaining.length === 0
            ? 0
            : perDay > 0
              ? Math.ceil(remaining.length / perDay)
              : null;

        let risk: 'done' | 'late' | 'high' | 'medium' | 'low' | 'unknown';
        if (remaining.length === 0) {
          risk = 'done';
        } else if (daysLeft !== null && daysLeft < 0) {
          risk = 'late';
        } else if (daysLeft === null) {
          risk = 'unknown';
        } else if (projectedDays === null || projectedDays > daysLeft) {
          risk = 'high';
        } else if (projectedDays > daysLeft * 0.8) {
          risk = 'medium';
        } else {
          risk = 'low';
        }

        return {
          id: version.id,
          name: version.name,
          endDate: version.endDate,
          daysLeft,
          totalCards: inVersion.length,
          doneCards: inVersion.length - remaining.length,
          remainingCards: remaining.length,
          remainingEstimatedHours: Math.round(remainingHours * 10) / 10,
          remainingWithoutEstimate: remaining.filter(
            (card) => !parseHours(card.estimatedHours),
          ).length,
          overdueCards: remaining.filter(isOverdue).length,
          completedLast14Days: throughput,
          projectedDaysToFinish: projectedDays,
          risk,
        };
      })
      .filter((version) => version.totalCards > 0 || versionId !== undefined);

    // Khối lượng theo thành viên
    const workload = ctx.board.members
      .map((member) => {
        const mine = open.filter(
          (card) => card.assigneeUserId === member.userId,
        );
        return {
          userId: member.userId,
          name: member.displayName,
          openCards: mine.length,
          remainingEstimatedHours:
            Math.round(
              mine.reduce(
                (sum, card) => sum + parseHours(card.estimatedHours),
                0,
              ) * 10,
            ) / 10,
          overdueCards: mine.filter(isOverdue).length,
          highPriorityOpen: mine.filter((card) => card.priority === 3).length,
        };
      })
      .filter((member) => member.openCards > 0)
      .sort(
        (a, b) =>
          b.remainingEstimatedHours - a.remainingEstimatedHours ||
          b.openCards - a.openCards,
      );

    const median = (values: number[]) => {
      if (values.length === 0) return 0;
      const sorted = [...values].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
    };
    const medianCards = median(workload.map((member) => member.openCards));
    const overloaded = workload
      .filter(
        (member) =>
          member.overdueCards >= 2 ||
          (workload.length > 1 &&
            member.openCards >= Math.max(3, medianCards * 1.5)),
      )
      .map((member) => member.name);

    const staleBefore = addDays(ctx.today, -STALE_AFTER_DAYS);
    const stale = open
      .filter(
        (card) =>
          card.columnId !== firstColumnId &&
          card.updatedAt.toISOString().slice(0, 10) < staleBefore,
      )
      .sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime());
    const overdue = open
      .filter(isOverdue)
      .sort((a, b) => a.dueDate!.getTime() - b.dueDate!.getTime());
    const unassignedHigh = open.filter(
      (card) => card.assigneeUserId === null && card.priority === 3,
    );

    const brief = (card: (typeof cards)[number]) => ({
      cardCode: card.cardCode,
      title: card.title,
      assignee: memberName(ctx, card.assigneeUserId),
      dueDate: toIsoDate(card.dueDate),
      lastUpdated: toIsoDate(card.updatedAt),
    });

    const flagged = [...overdue, ...unassignedHigh, ...stale]
      .map((card) => card.id)
      .filter((id, index, all) => all.indexOf(id) === index)
      .slice(0, MAX_CARDS_IN_UI);
    const summaries = await toCardSummaries(ctx, flagged);

    const content = {
      asOf: ctx.today,
      method:
        `Projection = remaining cards ÷ (cards completed in the last ${THROUGHPUT_WINDOW_DAYS} days ÷ ${THROUGHPUT_WINDOW_DAYS}). ` +
        'risk: late = past end date with work left; high = projection exceeds days left or no recent completions; ' +
        'medium = projection uses >80% of days left. Overloaded = ≥2 overdue cards or open cards ≥ 1.5× the median.',
      totals: {
        openCards: open.length,
        overdueCards: overdue.length,
        staleCards: stale.length,
        unassignedHighPriority: unassignedHigh.length,
      },
      versions,
      workload,
      overloaded,
      overdue: overdue.slice(0, 10).map(brief),
      stale: stale.slice(0, 10).map(brief),
      unassignedHighPriority: unassignedHigh.slice(0, 10).map(brief),
    };

    const risky = versions.filter(
      (v) => v.risk === 'late' || v.risk === 'high',
    ).length;
    return {
      content: JSON.stringify(content),
      summary: `${risky} version rủi ro, ${overdue.length} quá hạn, ${stale.length} đứng yên, ${overloaded.length} người quá tải`,
      events:
        summaries.length > 0
          ? [
              {
                type: 'cards' as const,
                items: summaries,
                total: flagged.length,
              },
            ]
          : [],
    };
  },
});
