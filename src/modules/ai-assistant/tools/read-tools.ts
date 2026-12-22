import { Prisma } from '@prisma/client';
import { LlmTool } from '../llm/llm-provider.interface';
import { AiCardSummary } from '../ai-stream-event';
import { aiCardSelect, toIsoDate } from '../board-context.service';
import {
  AiToolContext,
  ToolInputError,
  asRecord,
  optionalBool,
  optionalDate,
  optionalInt,
  optionalIntArray,
  optionalString,
  priorityLabel,
  truncate,
} from './tool-context';

const MAX_SEARCH_LIMIT = 50;
const DEFAULT_SEARCH_LIMIT = 20;
const MAX_CARDS_IN_UI = 20;
/** Trần an toàn cho card có lượng comment bất thường (~200 x 600 ký tự). */
const MAX_COMMENTS_FOR_MODEL = 200;

const attachmentSelect = {
  where: { deletedAt: null },
  orderBy: { createdAt: 'asc' as const },
  select: {
    id: true,
    fileName: true,
    mimeType: true,
    fileSize: true,
    createdAt: true,
  },
};

export const parseHours = (value: string | null): number => {
  if (!value) {
    return 0;
  }
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : 0;
};

const buildCommonWhere = (
  ctx: AiToolContext,
  filters: {
    columnIds?: number[];
    assigneeUserIds?: number[];
    priorities?: number[];
    issueTypeIds?: number[];
    versionIds?: number[];
    dueBefore?: string;
    dueAfter?: string;
    overdueOnly?: boolean;
    unassignedOnly?: boolean;
    excludeDone?: boolean;
  },
): Prisma.CardWhereInput => {
  const doneColumnIds = ctx.boardContext.doneColumnIds(ctx.board);
  const inFilter = (values?: number[]) =>
    values && values.length > 0 ? { in: values } : undefined;

  return {
    boardId: ctx.boardId,
    deletedAt: null,
    ...(inFilter(filters.columnIds)
      ? { columnId: inFilter(filters.columnIds) }
      : {}),
    ...(inFilter(filters.assigneeUserIds)
      ? { assigneeUserId: inFilter(filters.assigneeUserIds) }
      : {}),
    ...(inFilter(filters.priorities)
      ? { priority: inFilter(filters.priorities) }
      : {}),
    ...(inFilter(filters.issueTypeIds)
      ? { issueTypeId: inFilter(filters.issueTypeIds) }
      : {}),
    ...(inFilter(filters.versionIds)
      ? { versionId: inFilter(filters.versionIds) }
      : {}),
    ...(filters.unassignedOnly ? { assigneeUserId: null } : {}),
    ...(filters.dueBefore || filters.dueAfter
      ? {
          dueDate: {
            ...(filters.dueBefore ? { lte: new Date(filters.dueBefore) } : {}),
            ...(filters.dueAfter ? { gte: new Date(filters.dueAfter) } : {}),
          },
        }
      : {}),
    ...(filters.overdueOnly
      ? {
          dueDate: { lt: new Date(ctx.today) },
          ...(doneColumnIds.length > 0
            ? { columnId: { notIn: doneColumnIds } }
            : {}),
        }
      : {}),
    ...(filters.excludeDone && doneColumnIds.length > 0
      ? { columnId: { notIn: doneColumnIds } }
      : {}),
  };
};

const commonFilterSchema = {
  columnIds: {
    type: 'array',
    items: { type: 'integer' },
    description: 'Lọc theo cột (trạng thái). Dùng id cột trong board context.',
  },
  assigneeUserIds: {
    type: 'array',
    items: { type: 'integer' },
    description: 'Lọc theo người được giao (userId trong board context).',
  },
  priorities: {
    type: 'array',
    items: { type: 'integer', enum: [1, 2, 3] },
    description: '1=LOW, 2=MEDIUM, 3=HIGH.',
  },
  issueTypeIds: { type: 'array', items: { type: 'integer' } },
  versionIds: { type: 'array', items: { type: 'integer' } },
  dueBefore: {
    type: 'string',
    description: 'YYYY-MM-DD. Chỉ lấy card có dueDate <= ngày này.',
  },
  dueAfter: {
    type: 'string',
    description: 'YYYY-MM-DD. Chỉ lấy card có dueDate >= ngày này.',
  },
  overdueOnly: {
    type: 'boolean',
    description:
      'true = chỉ card quá hạn (dueDate < hôm nay và chưa ở cột done).',
  },
  unassignedOnly: {
    type: 'boolean',
    description: 'true = chỉ card chưa có người được giao.',
  },
  excludeDone: {
    type: 'boolean',
    description: 'true = bỏ qua các card ở cột done.',
  },
};

const parseCommonFilters = (input: Record<string, unknown>) => ({
  columnIds: optionalIntArray(input.columnIds, 'columnIds'),
  assigneeUserIds: optionalIntArray(input.assigneeUserIds, 'assigneeUserIds'),
  priorities: optionalIntArray(input.priorities, 'priorities'),
  issueTypeIds: optionalIntArray(input.issueTypeIds, 'issueTypeIds'),
  versionIds: optionalIntArray(input.versionIds, 'versionIds'),
  dueBefore: optionalDate(input.dueBefore, 'dueBefore'),
  dueAfter: optionalDate(input.dueAfter, 'dueAfter'),
  overdueOnly: optionalBool(input.overdueOnly, 'overdueOnly'),
  unassignedOnly: optionalBool(input.unassignedOnly, 'unassignedOnly'),
  excludeDone: optionalBool(input.excludeDone, 'excludeDone'),
});

const summaryForModel = (card: AiCardSummary) => ({
  id: card.id,
  cardCode: card.cardCode,
  title: card.title,
  column: card.column.title,
  columnId: card.column.id,
  priority: priorityLabel(card.priority),
  assignee: card.assignee?.displayName ?? null,
  assigneeUserId: card.assignee?.id ?? null,
  issueType: card.issueType?.name ?? null,
  version: card.version?.name ?? null,
  startDate: card.startDate,
  dueDate: card.dueDate,
  isOverdue: card.isOverdue,
  isDone: card.isDone,
});

export const createSearchCardsTool = (ctx: AiToolContext): LlmTool => ({
  name: 'search_cards',
  label: 'Đang tìm card…',
  description:
    'Tìm/lọc card trong board hiện tại. Trả về danh sách card (tối đa 50) và tổng số khớp. ' +
    'Dùng khi người dùng hỏi "card nào…", "tìm…", "việc của ai…", "quá hạn", "chưa giao"… ' +
    'UI sẽ tự hiển thị danh sách card trả về, nên trong câu trả lời chỉ cần tóm tắt, không lặp lại bảng dài.',
  inputSchema: {
    type: 'object',
    properties: {
      text: {
        type: 'string',
        description:
          'Từ khoá tìm trong tiêu đề, mã card (vd BL-12) hoặc mô tả. Bỏ trống nếu chỉ lọc.',
      },
      ...commonFilterSchema,
      limit: {
        type: 'integer',
        description: `Số card tối đa (1–${MAX_SEARCH_LIMIT}, mặc định ${DEFAULT_SEARCH_LIMIT}).`,
      },
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const text = optionalString(input.text, 'text', 200)?.trim();
    const filters = parseCommonFilters(input);
    const limit = Math.min(
      Math.max(optionalInt(input.limit, 'limit') ?? DEFAULT_SEARCH_LIMIT, 1),
      MAX_SEARCH_LIMIT,
    );

    const where: Prisma.CardWhereInput = {
      ...buildCommonWhere(ctx, filters),
      ...(text
        ? {
            OR: [
              { title: { contains: text, mode: 'insensitive' } },
              { cardCode: { contains: text, mode: 'insensitive' } },
              { description: { contains: text, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, cards] = await ctx.prisma.$transaction([
      ctx.prisma.card.count({ where }),
      ctx.prisma.card.findMany({
        where,
        take: limit,
        orderBy: [
          { dueDate: { sort: 'asc', nulls: 'last' } },
          { updatedAt: 'desc' },
        ],
        select: aiCardSelect,
      }),
    ]);

    const items = cards.map((card) =>
      ctx.boardContext.toCardSummary(card, ctx.board, ctx.today),
    );

    return {
      content: JSON.stringify({
        total,
        returned: items.length,
        items: items.map(summaryForModel),
      }),
      summary: `${total} card`,
      events:
        items.length > 0
          ? [{ type: 'cards', items: items.slice(0, MAX_CARDS_IN_UI), total }]
          : [],
    };
  },
});

export const createGetCardTool = (ctx: AiToolContext): LlmTool => ({
  name: 'get_card',
  label: 'Đang đọc card…',
  description:
    'Lấy chi tiết một card (mô tả đầy đủ + 10 comment gần nhất) theo cardId hoặc cardCode (vd "BL-12"). ' +
    'Dùng khi cần tóm tắt, phân tích hoặc trước khi đề xuất sửa/xoá card. ' +
    'Kết quả có danh sách file đính kèm (attachmentId); muốn xem nội dung file thì gọi read_attachment.',
  inputSchema: {
    type: 'object',
    properties: {
      cardId: { type: 'integer' },
      cardCode: { type: 'string', description: 'Mã card, vd "BL-12".' },
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const cardId = optionalInt(input.cardId, 'cardId');
    const cardCode = optionalString(input.cardCode, 'cardCode', 40)?.trim();
    if (cardId === undefined && !cardCode) {
      throw new ToolInputError('Provide cardId or cardCode.');
    }

    const card = await ctx.prisma.card.findFirst({
      where: {
        boardId: ctx.boardId,
        deletedAt: null,
        ...(cardId !== undefined
          ? { id: cardId }
          : { cardCode: { equals: cardCode, mode: 'insensitive' } }),
      },
      select: {
        ...aiCardSelect,
        registeredBy: { select: { displayName: true } },
        attachments: attachmentSelect,
        comments: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'asc' },
          select: {
            id: true,
            type: true,
            content: true,
            createdAt: true,
            user: { select: { displayName: true } },
            attachments: attachmentSelect,
          },
        },
      },
    });

    if (!card) {
      throw new ToolInputError('Card not found in this board.');
    }

    const summary = ctx.boardContext.toCardSummary(card, ctx.board, ctx.today);

    // Giữ comment mới nhất nếu vượt trần; báo số bị bỏ để model không đoán.
    const omittedComments = Math.max(
      0,
      card.comments.length - MAX_COMMENTS_FOR_MODEL,
    );
    const comments = card.comments.slice(omittedComments);
    const toAttachment = (file: {
      id: number;
      fileName: string;
      mimeType: string;
      fileSize: number;
      createdAt: Date;
    }) => ({
      // id để gọi read_attachment khi cần đọc nội dung file.
      attachmentId: file.id,
      fileName: file.fileName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
      at: toIsoDate(file.createdAt),
    });

    return {
      content: JSON.stringify({
        ...summaryForModel(summary),
        description: truncate(card.description, 4000),
        estimatedHours: card.estimatedHours,
        actualHours: card.actualHours,
        registeredBy: card.registeredBy?.displayName ?? null,
        createdAt: toIsoDate(card.createdAt),
        updatedAt: toIsoDate(card.updatedAt),
        attachments: card.attachments.map(toAttachment),
        totalComments: card.comments.length,
        ...(omittedComments > 0
          ? { note: `${omittedComments} oldest comments omitted.` }
          : {}),
        // Thứ tự cũ -> mới để model nắm được diễn biến.
        comments: comments.map((comment) => ({
          by: comment.user.displayName,
          type: comment.type,
          at: comment.createdAt.toISOString(),
          content: truncate(comment.content, 600),
          ...(comment.attachments.length > 0
            ? { attachments: comment.attachments.map(toAttachment) }
            : {}),
        })),
      }),
      summary: card.cardCode,
      events: [{ type: 'cards', items: [summary], total: 1 }],
    };
  },
});

type GroupBy = 'column' | 'assignee' | 'priority' | 'issueType' | 'version';

const GROUP_FIELD: Record<
  GroupBy,
  'columnId' | 'assigneeUserId' | 'priority' | 'issueTypeId' | 'versionId'
> = {
  column: 'columnId',
  assignee: 'assigneeUserId',
  priority: 'priority',
  issueType: 'issueTypeId',
  version: 'versionId',
};

export const createGetStatisticsTool = (ctx: AiToolContext): LlmTool => ({
  name: 'get_statistics',
  label: 'Đang thống kê…',
  description:
    'Thống kê số card theo nhóm (cột/trạng thái, người được giao, ưu tiên, loại, version), ' +
    'kèm tổng số, số quá hạn, chưa giao, đã xong và tổng giờ ước tính/thực tế. ' +
    'Có thể lọc bằng các bộ lọc như search_cards. Dùng cho câu hỏi "bao nhiêu", "tiến độ", "ai đang ôm nhiều việc"…',
  inputSchema: {
    type: 'object',
    properties: {
      groupBy: {
        type: 'string',
        enum: ['column', 'assignee', 'priority', 'issueType', 'version'],
        description: 'Nhóm thống kê. Mặc định "column".',
      },
      ...commonFilterSchema,
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const groupBy = (optionalString(input.groupBy, 'groupBy', 20) ??
      'column') as GroupBy;
    if (!GROUP_FIELD[groupBy]) {
      throw new ToolInputError(
        'groupBy must be one of column, assignee, priority, issueType, version.',
      );
    }
    const filters = parseCommonFilters(input);
    const where = buildCommonWhere(ctx, filters);
    const doneColumnIds = ctx.boardContext.doneColumnIds(ctx.board);
    const field = GROUP_FIELD[groupBy];

    // Board thường nhỏ: lấy các field cần nhóm rồi đếm trong JS (tránh
    // kiểu generic rườm rà của prisma.groupBy với field động).
    const cards = await ctx.prisma.card.findMany({
      where,
      take: 5000,
      select: {
        columnId: true,
        assigneeUserId: true,
        priority: true,
        issueTypeId: true,
        versionId: true,
        dueDate: true,
        estimatedHours: true,
        actualHours: true,
      },
    });
    const total = cards.length;
    const isDoneColumn = (columnId: number) => doneColumnIds.includes(columnId);
    const overdue = cards.filter(
      (card) =>
        !!card.dueDate &&
        toIsoDate(card.dueDate)! < ctx.today &&
        !isDoneColumn(card.columnId),
    ).length;
    const unassigned = cards.filter(
      (card) => card.assigneeUserId === null,
    ).length;
    const done = cards.filter((card) => isDoneColumn(card.columnId)).length;
    const counts = new Map<number | null, number>();
    for (const card of cards) {
      const key = card[field];
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const hourRows = cards;

    const labelFor = (key: number | null): string => {
      if (key === null) {
        return groupBy === 'assignee' ? '(chưa giao)' : '(không có)';
      }
      switch (groupBy) {
        case 'column':
          return (
            ctx.board.columns.find((item) => item.id === key)?.title ??
            String(key)
          );
        case 'assignee':
          return (
            ctx.board.members.find((item) => item.userId === key)
              ?.displayName ?? String(key)
          );
        case 'priority':
          return priorityLabel(key) ?? String(key);
        case 'issueType':
          return (
            ctx.board.issueTypes.find((item) => item.id === key)?.name ??
            String(key)
          );
        case 'version':
          return (
            ctx.board.versions.find((item) => item.id === key)?.name ??
            String(key)
          );
      }
    };

    const rows = [...counts.entries()]
      .map(([key, count]) => ({ key, label: labelFor(key), count }))
      .sort((a, b) => b.count - a.count);

    // Thêm các cột/thành viên chưa có card để bảng đầy đủ.
    if (groupBy === 'column') {
      for (const column of ctx.board.columns) {
        if (!rows.some((row) => row.key === column.id)) {
          rows.push({ key: column.id, label: column.title, count: 0 });
        }
      }
      rows.sort(
        (a, b) =>
          (ctx.board.columns.find((c) => c.id === a.key)?.position ?? 0) -
          (ctx.board.columns.find((c) => c.id === b.key)?.position ?? 0),
      );
    }

    const hours = hourRows.reduce(
      (acc, row) => ({
        estimated: acc.estimated + parseHours(row.estimatedHours),
        actual: acc.actual + parseHours(row.actualHours),
      }),
      { estimated: 0, actual: 0 },
    );

    return {
      content: JSON.stringify({
        groupBy,
        total,
        overdue,
        unassigned,
        done,
        hours: {
          estimated: Math.round(hours.estimated * 100) / 100,
          actual: Math.round(hours.actual * 100) / 100,
        },
        rows,
      }),
      summary: `${total} card, ${overdue} quá hạn`,
    };
  },
});
