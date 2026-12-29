import { randomUUID } from 'node:crypto';
import { LlmTool, LlmToolResult } from '../llm/llm-provider.interface';
import {
  AiProposal,
  AiProposalField,
  AiProposalItem,
} from '../ai-stream-event';
import {
  AiCardRecord,
  aiCardSelect,
  toIsoDate,
} from '../board-context.service';
import {
  AiToolContext,
  ToolInputError,
  asRecord,
  optionalDate,
  optionalHours,
  optionalInt,
  optionalPriority,
  optionalString,
  priorityLabel,
  requiredInt,
  resolveColumn,
  resolveIssueType,
  resolveMember,
  resolveVersion,
} from './tool-context';

const TITLE_MIN = 3;
const TITLE_MAX = 50;

const newProposalId = () => `p_${randomUUID().replace(/-/g, '').slice(0, 10)}`;

const cardFieldSchema = {
  title: {
    type: 'string',
    description: `Tiêu đề card, ${TITLE_MIN}–${TITLE_MAX} ký tự.`,
  },
  description: { type: 'string', description: 'Mô tả (markdown).' },
  columnId: {
    type: 'integer',
    description: 'Id cột/trạng thái (lấy từ board context).',
  },
  priority: {
    type: 'integer',
    enum: [1, 2, 3],
    description: '1=LOW, 2=MEDIUM, 3=HIGH.',
  },
  assigneeUserId: {
    type: 'integer',
    description: 'userId người được giao (phải là thành viên board).',
  },
  issueTypeId: { type: 'integer' },
  versionId: { type: 'integer' },
  startDate: { type: 'string', description: 'YYYY-MM-DD' },
  dueDate: { type: 'string', description: 'YYYY-MM-DD' },
  estimatedHours: {
    type: 'string',
    description: 'Giờ ước tính, vd "4" hoặc "2.5".',
  },
  actualHours: { type: 'string', description: 'Giờ thực tế, vd "3".' },
};

const validateTitle = (title: string | undefined, required: boolean) => {
  if (title === undefined) {
    if (required) {
      throw new ToolInputError('"title" is required.');
    }
    return undefined;
  }
  const trimmed = title.trim();
  if (trimmed.length < TITLE_MIN || trimmed.length > TITLE_MAX) {
    throw new ToolInputError(
      `"title" must be ${TITLE_MIN}–${TITLE_MAX} characters (got ${trimmed.length}). Shorten it and retry.`,
    );
  }
  return trimmed;
};

const ensureDateRange = (
  startDate: string | null | undefined,
  dueDate: string | null | undefined,
) => {
  if (startDate && dueDate && startDate > dueDate) {
    throw new ToolInputError(
      '"startDate" must be before or equal to "dueDate".',
    );
  }
};

const pendingResult = (
  proposal: AiProposal,
  summary: string,
  extraNote = '',
) => ({
  content: JSON.stringify({
    proposalId: proposal.id,
    status: 'pending_user_confirmation',
    note:
      'The proposal is now shown to the user with Apply/Cancel buttons. ' +
      'Nothing has been changed yet. Briefly tell the user to review and confirm; ' +
      'do not repeat every field and do not call this tool again for the same change.' +
      extraNote,
  }),
  summary,
  events: [{ type: 'proposal' as const, proposal }],
});

const CARD_REF_HINT =
  'Prefer "cardCode" (e.g. "BL-12", exactly as shown to the user). ' +
  'A card code is NOT an id: never derive cardId from the number in a code.';

const cardRefSchema = {
  cardCode: {
    type: 'string',
    description: 'Mã card, vd "BL-12" (ưu tiên dùng).',
  },
  cardId: {
    type: 'integer',
    description:
      'Id nội bộ lấy từ kết quả search_cards/get_card. KHÔNG phải số trong mã card.',
  },
};

/**
 * Tìm card theo cardCode (ưu tiên) hoặc cardId. Mã card (TBL-50) và id nội bộ
 * (83) khác nhau, model hay lấy nhầm số trong mã làm id → nếu truyền cả hai mà
 * lệch nhau thì báo lỗi để model tự sửa thay vì đề xuất sửa nhầm card khác.
 */
const loadCard = async (ctx: AiToolContext, input: Record<string, unknown>) => {
  const cardId = optionalInt(input.cardId, 'cardId');
  const cardCode = optionalString(input.cardCode, 'cardCode', 40)?.trim();
  if (cardId === undefined && !cardCode) {
    throw new ToolInputError(
      `Provide "cardCode" or "cardId". ${CARD_REF_HINT}`,
    );
  }

  const card = await ctx.prisma.card.findFirst({
    where: {
      boardId: ctx.boardId,
      deletedAt: null,
      ...(cardCode
        ? { cardCode: { equals: cardCode, mode: 'insensitive' as const } }
        : { id: cardId }),
    },
    select: aiCardSelect,
  });
  if (!card) {
    throw new ToolInputError(
      `Card ${cardCode ?? cardId} not found in this board. Use search_cards to find the right card.`,
    );
  }
  if (cardCode && cardId !== undefined && card.id !== cardId) {
    throw new ToolInputError(
      `cardId ${cardId} does not match ${card.cardCode} (its cardId is ${card.id}). ${CARD_REF_HINT}`,
    );
  }
  return card;
};

export const createProposeCreateCardTool = (ctx: AiToolContext): LlmTool => ({
  name: 'propose_create_card',
  label: 'Đang soạn đề xuất tạo card…',
  description:
    'Đề xuất tạo card mới. KHÔNG tạo ngay: người dùng sẽ thấy bản xem trước và bấm "Tạo card" để xác nhận. ' +
    'Gọi khi người dùng yêu cầu tạo card/ticket/task. Phải có title và columnId; ' +
    'nếu người dùng không nói cột thì chọn cột đầu tiên (backlog/to do). Nếu tên người không khớp duy nhất một thành viên, hỏi lại thay vì đoán.',
  inputSchema: {
    type: 'object',
    properties: cardFieldSchema,
    required: ['title', 'columnId'],
    additionalProperties: false,
  },
  // Thân hàm đồng bộ, bọc Promise để mọi lỗi validate thành rejection
  // (hợp đồng LlmTool.run luôn trả Promise).
  run: (rawInput) =>
    Promise.resolve().then(() => buildCreateProposal(ctx, rawInput)),
});

type CreateItem = {
  title: string;
  payload: Record<string, unknown>;
  fields: AiProposalField[];
};

/** Validate + resolve một card cần tạo (dùng chung cho tạo lẻ và tạo hàng loạt). */
const buildCreateItem = (ctx: AiToolContext, rawInput: unknown): CreateItem => {
  const input = asRecord(rawInput);
  const title = validateTitle(optionalString(input.title, 'title', 500), true)!;
  const description = optionalString(input.description, 'description');
  const column = resolveColumn(ctx, requiredInt(input.columnId, 'columnId'));
  const priority = optionalPriority(input.priority, 'priority');
  const assigneeUserId = optionalInt(input.assigneeUserId, 'assigneeUserId');
  const assignee =
    assigneeUserId !== undefined
      ? resolveMember(ctx, assigneeUserId)
      : undefined;
  const issueTypeId = optionalInt(input.issueTypeId, 'issueTypeId');
  const issueType =
    issueTypeId !== undefined ? resolveIssueType(ctx, issueTypeId) : undefined;
  const versionId = optionalInt(input.versionId, 'versionId');
  const version =
    versionId !== undefined ? resolveVersion(ctx, versionId) : undefined;
  const startDate = optionalDate(input.startDate, 'startDate');
  const dueDate = optionalDate(input.dueDate, 'dueDate');
  ensureDateRange(startDate, dueDate);
  const estimatedHours = optionalHours(input.estimatedHours, 'estimatedHours');
  const actualHours = optionalHours(input.actualHours, 'actualHours');

  const payload: Record<string, unknown> = {
    boardId: ctx.boardId,
    columnId: column.id,
    title,
    ...(description !== undefined ? { description } : {}),
    ...(priority !== undefined ? { priority } : {}),
    ...(assignee ? { assigneeUserId: assignee.userId } : {}),
    ...(issueType ? { issueTypeId: issueType.id } : {}),
    ...(version ? { versionId: version.id } : {}),
    ...(startDate ? { startDate } : {}),
    ...(dueDate ? { dueDate } : {}),
    ...(estimatedHours ? { estimatedHours } : {}),
    ...(actualHours ? { actualHours } : {}),
  };

  const fields: AiProposalField[] = [
    { key: 'title', label: 'title', after: title },
    { key: 'column', label: 'column', after: column.title },
  ];
  if (priority !== undefined) {
    fields.push({
      key: 'priority',
      label: 'priority',
      after: priorityLabel(priority),
    });
  }
  if (assignee) {
    fields.push({
      key: 'assignee',
      label: 'assignee',
      after: assignee.displayName,
    });
  }
  if (issueType) {
    fields.push({
      key: 'issueType',
      label: 'issueType',
      after: issueType.name,
    });
  }
  if (version) {
    fields.push({ key: 'version', label: 'version', after: version.name });
  }
  if (startDate) {
    fields.push({ key: 'startDate', label: 'startDate', after: startDate });
  }
  if (dueDate) {
    fields.push({ key: 'dueDate', label: 'dueDate', after: dueDate });
  }
  if (estimatedHours) {
    fields.push({
      key: 'estimatedHours',
      label: 'estimatedHours',
      after: estimatedHours,
    });
  }
  if (actualHours) {
    fields.push({
      key: 'actualHours',
      label: 'actualHours',
      after: actualHours,
    });
  }
  if (description) {
    fields.push({
      key: 'description',
      label: 'description',
      after: description,
    });
  }

  return { title, payload, fields };
};

const buildCreateProposal = (
  ctx: AiToolContext,
  rawInput: unknown,
): LlmToolResult => {
  const { title, payload, fields } = buildCreateItem(ctx, rawInput);
  const proposal: AiProposal = {
    id: newProposalId(),
    type: 'create_card',
    payload,
    fields,
  };

  return pendingResult(proposal, `Đề xuất tạo "${title}"`);
};

type UpdateItem = {
  payload: Record<string, unknown>;
  fields: AiProposalField[];
};

/**
 * So `changes` với card hiện tại, chỉ giữ field thực sự đổi. Không còn gì đổi
 * thì báo lỗi để model hỏi lại người dùng.
 */
const buildUpdateItem = (
  ctx: AiToolContext,
  card: AiCardRecord,
  changes: Record<string, unknown>,
): UpdateItem => {
  const payload: Record<string, unknown> = {};
  const fields: AiProposalField[] = [];
  const push = (
    key: string,
    before: string | null,
    after: string | null,
    value: unknown,
  ) => {
    if (before === after) {
      return;
    }
    payload[key] = value;
    fields.push({ key, label: key, before, after });
  };

  const title = validateTitle(
    optionalString(changes.title, 'title', 500),
    false,
  );
  if (title !== undefined) {
    push('title', card.title, title, title);
  }
  const description = optionalString(changes.description, 'description');
  if (description !== undefined) {
    push('description', card.description ?? null, description, description);
  }
  const columnId = optionalInt(changes.columnId, 'columnId');
  if (columnId !== undefined) {
    const column = resolveColumn(ctx, columnId);
    push('columnId', card.column.title, column.title, column.id);
  }
  const priority = optionalPriority(changes.priority, 'priority');
  if (priority !== undefined) {
    push(
      'priority',
      priorityLabel(card.priority),
      priorityLabel(priority),
      priority,
    );
  }
  const assigneeUserId = optionalInt(changes.assigneeUserId, 'assigneeUserId');
  if (assigneeUserId !== undefined) {
    const member = resolveMember(ctx, assigneeUserId);
    push(
      'assigneeUserId',
      card.assignee?.displayName ?? null,
      member.displayName,
      member.userId,
    );
  }
  const issueTypeId = optionalInt(changes.issueTypeId, 'issueTypeId');
  if (issueTypeId !== undefined) {
    const issueType = resolveIssueType(ctx, issueTypeId);
    push(
      'issueTypeId',
      card.issueType?.name ?? null,
      issueType.name,
      issueType.id,
    );
  }
  const versionId = optionalInt(changes.versionId, 'versionId');
  if (versionId !== undefined) {
    const version = resolveVersion(ctx, versionId);
    push('versionId', card.version?.name ?? null, version.name, version.id);
  }
  const startDate = optionalDate(changes.startDate, 'startDate');
  if (startDate !== undefined) {
    push('startDate', toIsoDate(card.startDate), startDate, startDate);
  }
  const dueDate = optionalDate(changes.dueDate, 'dueDate');
  if (dueDate !== undefined) {
    push('dueDate', toIsoDate(card.dueDate), dueDate, dueDate);
  }
  ensureDateRange(
    startDate ?? toIsoDate(card.startDate),
    dueDate ?? toIsoDate(card.dueDate),
  );
  const estimatedHours = optionalHours(
    changes.estimatedHours,
    'estimatedHours',
  );
  if (estimatedHours !== undefined) {
    push('estimatedHours', card.estimatedHours, estimatedHours, estimatedHours);
  }
  const actualHours = optionalHours(changes.actualHours, 'actualHours');
  if (actualHours !== undefined) {
    push('actualHours', card.actualHours, actualHours, actualHours);
  }

  if (fields.length === 0) {
    throw new ToolInputError(
      'No effective change: every value in "changes" equals the current value. Ask the user what to change.',
    );
  }

  return { payload, fields };
};

export const createProposeUpdateCardTool = (ctx: AiToolContext): LlmTool => ({
  name: 'propose_update_card',
  label: 'Đang soạn đề xuất cập nhật…',
  description:
    'Đề xuất cập nhật một card có sẵn (đổi cột/trạng thái, assignee, hạn, ưu tiên, tiêu đề, mô tả, giờ…). ' +
    'KHÔNG sửa ngay: người dùng xem diff trước→sau rồi bấm "Áp dụng". ' +
    'Chỉ truyền các field cần đổi trong "changes". Xác định card bằng cardCode (vd "BL-12"); ' +
    'nếu không chắc mã, dùng search_cards/get_card trước.',
  inputSchema: {
    type: 'object',
    properties: {
      ...cardRefSchema,
      changes: {
        type: 'object',
        properties: cardFieldSchema,
        additionalProperties: false,
      },
      reason: {
        type: 'string',
        description: 'Lý do ngắn (tuỳ chọn), hiện cho người dùng.',
      },
    },
    required: ['changes'],
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const changes = asRecord(input.changes);
    const reason = optionalString(input.reason, 'reason', 300);
    const card = await loadCard(ctx, input);
    const summary = ctx.boardContext.toCardSummary(card, ctx.board, ctx.today);

    const { payload, fields } = buildUpdateItem(ctx, card, changes);

    const proposal: AiProposal = {
      id: newProposalId(),
      type: 'update_card',
      payload: { cardId: card.id, changes: payload },
      card: summary,
      fields,
      reason,
    };

    return pendingResult(proposal, `Đề xuất sửa ${card.cardCode}`);
  },
});

export const createProposeDeleteCardTool = (ctx: AiToolContext): LlmTool => ({
  name: 'propose_delete_card',
  label: 'Đang soạn đề xuất xoá…',
  description:
    'Đề xuất xoá một card. KHÔNG xoá ngay: người dùng phải bấm xác nhận. ' +
    'Chỉ gọi khi người dùng yêu cầu xoá rõ ràng. Xác định card bằng cardCode (vd "BL-12"); ' +
    'nếu không chắc mã, dùng search_cards trước.',
  inputSchema: {
    type: 'object',
    properties: {
      ...cardRefSchema,
      reason: { type: 'string', description: 'Lý do ngắn (tuỳ chọn).' },
    },
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const reason = optionalString(input.reason, 'reason', 300);
    const card = await loadCard(ctx, input);
    const summary = ctx.boardContext.toCardSummary(card, ctx.board, ctx.today);

    const proposal: AiProposal = {
      id: newProposalId(),
      type: 'delete_card',
      payload: { cardId: card.id },
      card: summary,
      fields: [
        { key: 'cardCode', label: 'cardCode', before: card.cardCode },
        { key: 'title', label: 'title', before: card.title },
        { key: 'column', label: 'column', before: card.column.title },
      ],
      reason,
    };

    return pendingResult(proposal, `Đề xuất xoá ${card.cardCode}`);
  },
});

/* ─── Đề xuất hàng loạt: một thẻ xác nhận, người dùng bỏ chọn từng dòng ─── */

export const MAX_BULK_CREATE = 20;
export const MAX_BULK_UPDATE = 30;

/** Gắn số thứ tự dòng vào lỗi validate để model biết sửa dòng nào. */
const atIndex = <T>(index: number, build: () => T): T => {
  try {
    return build();
  } catch (error) {
    if (error instanceof ToolInputError) {
      throw new ToolInputError(`Item #${index + 1}: ${error.message}`);
    }
    throw error;
  }
};

const readArray = (value: unknown, field: string, max: number): unknown[] => {
  if (!Array.isArray(value) || value.length === 0) {
    throw new ToolInputError(`"${field}" must be a non-empty array.`);
  }
  if (value.length > max) {
    throw new ToolInputError(
      `"${field}" has ${value.length} items; at most ${max} per proposal. Split it into several proposals.`,
    );
  }
  return value;
};

/** Giá trị model phải truyền khi cố ý không giao card cho ai. */
const UNASSIGNED = 0;

/**
 * Tạo hàng loạt: bắt model quyết định người phụ trách cho TỪNG card. Để trường
 * này tuỳ chọn thì Gemini hay bỏ trống dù câu trả lời vẫn ghi đã giao, người
 * dùng bấm tạo sẽ ra card không có ai làm.
 */
const bulkCreateFieldSchema = {
  ...cardFieldSchema,
  assigneeUserId: {
    type: 'integer',
    description:
      'BẮT BUỘC. userId người được giao (thành viên board). ' +
      `Truyền ${UNASSIGNED} nếu người dùng không yêu cầu giao việc.`,
  },
};

const isMissing = (value: unknown) =>
  value === undefined || value === null || value === '';

const rowList = (indexes: number[]) =>
  indexes.map((index) => `#${index + 1}`).join(', ');

/** Báo một lần mọi dòng thiếu người phụ trách để model sửa trong một lượt. */
const ensureAssigneesDecided = (rows: Record<string, unknown>[]) => {
  const missing = rows.flatMap((row, index) =>
    isMissing(row.assigneeUserId) ? [index] : [],
  );
  if (missing.length > 0) {
    throw new ToolInputError(
      `Item ${rowList(missing)}: "assigneeUserId" is missing. Call the tool again with every card: ` +
        `pass the userId of the person you chose, or ${UNASSIGNED} to leave a card unassigned on purpose.`,
    );
  }
};

export const createProposeCreateCardsTool = (ctx: AiToolContext): LlmTool => ({
  name: 'propose_create_cards',
  label: 'Đang soạn đề xuất tạo nhiều card…',
  description:
    `Đề xuất tạo NHIỀU card (2–${MAX_BULK_CREATE}) trong một lần xác nhận. Dùng khi người dùng muốn chia nhỏ ` +
    'một card/tính năng lớn thành các task con, hoặc dán yêu cầu/đặc tả và muốn dựng backlog. ' +
    'Mỗi card cần title (3–50 ký tự) và columnId; nên kèm estimatedHours và priority hợp lý. ' +
    'Khi chia nhỏ card hoặc đặc tả, kèm description ngắn (mục tiêu + tiêu chí hoàn thành); khi danh sách ' +
    'chỉ có tên việc thì bỏ trường description, không lặp lại title hay ghi nguồn của danh sách. Mỗi card phải có assigneeUserId: người bạn chọn khi người dùng nhờ giao việc, ' +
    `hoặc ${UNASSIGNED} khi họ không nhắc tới người làm. Khi chia nhỏ từ một card gốc, ghi "Thuộc <mã card gốc>" ở đầu description. ` +
    'Người dùng sẽ thấy danh sách có ô chọn và có thể bỏ bớt trước khi tạo.',
  inputSchema: {
    type: 'object',
    properties: {
      cards: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_BULK_CREATE,
        items: {
          type: 'object',
          properties: bulkCreateFieldSchema,
          required: ['title', 'columnId', 'assigneeUserId'],
          additionalProperties: false,
        },
      },
      reason: {
        type: 'string',
        description:
          'Một câu giải thích cách chia (tuỳ chọn), hiện cho người dùng.',
      },
    },
    required: ['cards'],
    additionalProperties: false,
  },
  run: (rawInput) =>
    Promise.resolve().then(() => {
      const input = asRecord(rawInput);
      const reason = optionalString(input.reason, 'reason', 300);
      const rows = readArray(input.cards, 'cards', MAX_BULK_CREATE).map(
        (raw, index) => atIndex(index, () => asRecord(raw)),
      );
      ensureAssigneesDecided(rows);

      const items: AiProposalItem[] = rows.map((row, index) => {
        const { payload, fields } = atIndex(index, () =>
          buildCreateItem(ctx, {
            ...row,
            assigneeUserId:
              Number(row.assigneeUserId) === UNASSIGNED
                ? undefined
                : row.assigneeUserId,
          }),
        );
        return { key: `i${index}`, type: 'create_card', payload, fields };
      });

      const titles = new Set<string>();
      items.forEach((item, index) => {
        const title = String(item.payload.title).toLowerCase();
        if (titles.has(title)) {
          throw new ToolInputError(
            `Item #${index + 1}: duplicate title "${String(item.payload.title)}". Every card needs a distinct title.`,
          );
        }
        titles.add(title);
      });

      const proposal: AiProposal = {
        id: newProposalId(),
        type: 'create_cards',
        payload: { count: items.length },
        fields: [],
        items,
        reason,
      };
      const unassigned = items.flatMap((item, index) =>
        item.payload.assigneeUserId === undefined ? [index] : [],
      );
      return pendingResult(
        proposal,
        `Đề xuất tạo ${items.length} card`,
        unassigned.length > 0
          ? ` Cards ${rowList(unassigned)} have NO assignee: never say they are assigned to someone.`
          : '',
      );
    }),
});

export const createProposeUpdateCardsTool = (ctx: AiToolContext): LlmTool => ({
  name: 'propose_update_cards',
  label: 'Đang soạn đề xuất sửa nhiều card…',
  description:
    `Đề xuất sửa NHIỀU card (2–${MAX_BULK_UPDATE}) trong một lần xác nhận, vd "dời hạn mọi card quá hạn của Lan sang thứ 6", ` +
    '"chuyển các card xong của version 1.2 sang Done", "giao lại việc của An cho Bình". ' +
    'Tìm card bằng search_cards trước, rồi truyền danh sách {cardCode, changes}. Mỗi card có thể đổi khác nhau. ' +
    'Người dùng thấy diff từng card, có ô chọn, và có thể bỏ bớt trước khi áp dụng.',
  inputSchema: {
    type: 'object',
    properties: {
      updates: {
        type: 'array',
        minItems: 1,
        maxItems: MAX_BULK_UPDATE,
        items: {
          type: 'object',
          properties: {
            ...cardRefSchema,
            changes: {
              type: 'object',
              properties: cardFieldSchema,
              additionalProperties: false,
            },
          },
          required: ['changes'],
          additionalProperties: false,
        },
      },
      reason: {
        type: 'string',
        description: 'Lý do ngắn (tuỳ chọn), hiện cho người dùng.',
      },
    },
    required: ['updates'],
    additionalProperties: false,
  },
  async run(rawInput) {
    const input = asRecord(rawInput);
    const reason = optionalString(input.reason, 'reason', 300);
    const rawUpdates = readArray(input.updates, 'updates', MAX_BULK_UPDATE);

    const items: AiProposalItem[] = [];
    const seen = new Set<number>();
    for (const [index, raw] of rawUpdates.entries()) {
      const record = atIndex(index, () => asRecord(raw));
      const card = await loadCard(ctx, record).catch((error: unknown) => {
        throw error instanceof ToolInputError
          ? new ToolInputError(`Item #${index + 1}: ${error.message}`)
          : error;
      });
      if (seen.has(card.id)) {
        throw new ToolInputError(
          `Item #${index + 1}: ${card.cardCode} appears twice. Merge its changes into one item.`,
        );
      }
      seen.add(card.id);
      const { payload, fields } = atIndex(index, () =>
        buildUpdateItem(ctx, card, asRecord(record.changes)),
      );
      items.push({
        key: `i${index}`,
        type: 'update_card',
        payload: { cardId: card.id, changes: payload },
        card: ctx.boardContext.toCardSummary(card, ctx.board, ctx.today),
        fields,
      });
    }

    const proposal: AiProposal = {
      id: newProposalId(),
      type: 'update_cards',
      payload: { count: items.length },
      fields: [],
      items,
      reason,
    };
    return pendingResult(proposal, `Đề xuất sửa ${items.length} card`);
  },
});
