import { BoardMemberRole } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import {
  AiBoardContext,
  AiBoardContextService,
} from '../board-context.service';
import {
  MAX_BULK_CREATE,
  createProposeCreateCardTool,
  createProposeCreateCardsTool,
  createProposeDeleteCardTool,
  createProposeUpdateCardTool,
  createProposeUpdateCardsTool,
} from './propose-tools';
import { AiToolContext, ToolInputError } from './tool-context';
import { CardSimilarityService } from '../similarity/card-similarity.service';
import { StorageService } from '@shared/storage/storage.service';
import { mockStorageService } from '../../../../test/factories/storage.factory';

const board: AiBoardContext = {
  id: 1,
  title: 'Taskboardly',
  boardCode: 'BL',
  description: null,
  columns: [
    {
      id: 10,
      title: 'To Do',
      statusColor: 'BLUE',
      position: 0,
      isDoneLike: false,
    },
    {
      id: 11,
      title: 'In Progress',
      statusColor: 'TEAL',
      position: 1,
      isDoneLike: false,
    },
    {
      id: 12,
      title: 'Done',
      statusColor: 'GREEN',
      position: 2,
      isDoneLike: true,
    },
  ],
  members: [
    {
      userId: 100,
      displayName: 'Hiếu',
      email: 'hieu@example.com',
      role: BoardMemberRole.ADMIN,
    },
    {
      userId: 101,
      displayName: 'Lan',
      email: 'lan@example.com',
      role: BoardMemberRole.MEMBER,
    },
  ],
  issueTypes: [{ id: 20, name: 'Task' }],
  versions: [{ id: 30, name: '1.2', startDate: null, endDate: null }],
};

const existingCard = {
  id: 12,
  boardId: 1,
  cardCode: 'BL-12',
  title: 'Fix login redirect',
  description: null,
  priority: 3,
  columnId: 11,
  column: { id: 11, title: 'In Progress', statusColor: 'TEAL' },
  assigneeUserId: 100,
  assignee: { id: 100, displayName: 'Hiếu', avatar: null },
  issueTypeId: null,
  issueType: null,
  versionId: null,
  version: null,
  startDate: null,
  dueDate: new Date('2026-10-10'),
  estimatedHours: null,
  actualHours: null,
  createdAt: new Date('2026-10-01'),
  updatedAt: new Date('2026-10-05'),
};

const buildContext = (
  overrides: Partial<AiToolContext> = {},
): AiToolContext => {
  const prisma = {
    card: {
      findFirst: jest.fn().mockResolvedValue(existingCard),
    },
  } as unknown as PrismaService;
  const boardContext = new AiBoardContextService(prisma, mockStorageService());

  return {
    boardId: 1,
    userId: 100,
    role: BoardMemberRole.ADMIN,
    canWrite: true,
    canDelete: true,
    board,
    today: '2026-10-12',
    prisma,
    boardContext,
    similarity: {} as CardSimilarityService,
    storage: {} as StorageService,
    ...overrides,
  };
};

describe('propose_create_card', () => {
  it('builds a proposal with resolved names and a payload for POST /cards', async () => {
    const tool = createProposeCreateCardTool(buildContext());
    const result = await tool.run({
      title: 'Viết API export CSV',
      columnId: 10,
      assigneeUserId: 101,
      priority: 'HIGH',
      dueDate: '2026-10-20',
    });

    const event = result.events?.[0];
    expect(event?.type).toBe('proposal');
    if (event?.type !== 'proposal') return;

    expect(event.proposal.type).toBe('create_card');
    expect(event.proposal.payload).toEqual({
      boardId: 1,
      columnId: 10,
      title: 'Viết API export CSV',
      priority: 3,
      assigneeUserId: 101,
      dueDate: '2026-10-20',
    });
    expect(event.proposal.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ key: 'column', after: 'To Do' }),
        expect.objectContaining({ key: 'assignee', after: 'Lan' }),
        expect.objectContaining({ key: 'priority', after: 'HIGH' }),
      ]),
    );
    expect(JSON.parse(result.content)).toMatchObject({
      status: 'pending_user_confirmation',
    });
  });

  it('rejects a title outside 3–50 characters so the model can fix it', async () => {
    const tool = createProposeCreateCardTool(buildContext());
    await expect(
      tool.run({ title: 'x'.repeat(60), columnId: 10 }),
    ).rejects.toBeInstanceOf(ToolInputError);
  });

  it('rejects a column or assignee that is not on the board', async () => {
    const tool = createProposeCreateCardTool(buildContext());
    await expect(
      tool.run({ title: 'Valid title', columnId: 999 }),
    ).rejects.toThrow(/columnId 999/);
    await expect(
      tool.run({ title: 'Valid title', columnId: 10, assigneeUserId: 555 }),
    ).rejects.toThrow(/assigneeUserId 555/);
  });

  it('rejects startDate after dueDate', async () => {
    const tool = createProposeCreateCardTool(buildContext());
    await expect(
      tool.run({
        title: 'Valid title',
        columnId: 10,
        startDate: '2026-10-22',
        dueDate: '2026-10-20',
      }),
    ).rejects.toThrow(/startDate/);
  });
});

describe('propose_update_card', () => {
  it('produces a before/after diff with only the changed fields', async () => {
    const tool = createProposeUpdateCardTool(buildContext());
    const result = await tool.run({
      cardId: 12,
      changes: { columnId: 12, dueDate: '2026-10-15', priority: 3 },
    });

    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');

    expect(event.proposal.type).toBe('update_card');
    expect(event.proposal.card?.cardCode).toBe('BL-12');
    expect(event.proposal.payload).toEqual({
      cardId: 12,
      changes: { columnId: 12, dueDate: '2026-10-15' },
    });
    expect(event.proposal.fields).toEqual([
      {
        key: 'columnId',
        label: 'columnId',
        before: 'In Progress',
        after: 'Done',
      },
      {
        key: 'dueDate',
        label: 'dueDate',
        before: '2026-10-10',
        after: '2026-10-15',
      },
    ]);
  });

  it('fails when nothing effectively changes', async () => {
    const tool = createProposeUpdateCardTool(buildContext());
    await expect(
      tool.run({ cardId: 12, changes: { priority: 3 } }),
    ).rejects.toThrow(/No effective change/);
  });

  it('fails when the card is not in this board', async () => {
    const ctx = buildContext();
    (ctx.prisma.card.findFirst as jest.Mock).mockResolvedValueOnce(null);
    const tool = createProposeUpdateCardTool(ctx);
    await expect(
      tool.run({ cardId: 999, changes: { columnId: 12 } }),
    ).rejects.toThrow(/not found/);
  });
});

describe('card lookup by cardCode', () => {
  it('finds the card by its code, not by the number inside the code', async () => {
    const ctx = buildContext();
    const tool = createProposeUpdateCardTool(ctx);
    const result = await tool.run({
      cardCode: 'bl-12',
      changes: { columnId: 12 },
    });

    expect(ctx.prisma.card.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          boardId: 1,
          deletedAt: null,
          cardCode: { equals: 'bl-12', mode: 'insensitive' },
        },
      }),
    );
    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');
    expect(event.proposal.payload).toEqual({
      cardId: 12,
      changes: { columnId: 12 },
    });
  });

  it('rejects a cardId that does not match the given cardCode', async () => {
    // Model đọc "BL-50" rồi đoán cardId 50 — nhưng id thật của BL-50 là 12.
    const tool = createProposeUpdateCardTool(buildContext());
    await expect(
      tool.run({ cardCode: 'BL-12', cardId: 50, changes: { columnId: 12 } }),
    ).rejects.toThrow(/cardId 50 does not match BL-12 \(its cardId is 12\)/);
  });

  it('requires cardCode or cardId', async () => {
    const update = createProposeUpdateCardTool(buildContext());
    await expect(update.run({ changes: { columnId: 12 } })).rejects.toThrow(
      /Provide "cardCode" or "cardId"/,
    );
    const remove = createProposeDeleteCardTool(buildContext());
    await expect(remove.run({})).rejects.toBeInstanceOf(ToolInputError);
  });

  it('lets delete proposals use the card code too', async () => {
    const tool = createProposeDeleteCardTool(buildContext());
    const result = await tool.run({ cardCode: 'BL-12' });
    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');
    expect(event.proposal.payload).toEqual({ cardId: 12 });
  });
});

describe('propose_delete_card', () => {
  it('returns a delete proposal with the card summary', async () => {
    const tool = createProposeDeleteCardTool(buildContext());
    const result = await tool.run({ cardId: 12, reason: 'duplicate' });
    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');

    expect(event.proposal.type).toBe('delete_card');
    expect(event.proposal.payload).toEqual({ cardId: 12 });
    expect(event.proposal.card?.isOverdue).toBe(true);
    expect(event.proposal.reason).toBe('duplicate');
  });
});

describe('propose_create_cards (bulk)', () => {
  it('builds one proposal with an item per card', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    const result = await tool.run({
      cards: [
        {
          title: 'Thiết kế màn hình',
          columnId: 10,
          assigneeUserId: 100,
          estimatedHours: '2',
        },
        { title: 'Viết API', columnId: 10, assigneeUserId: 101 },
      ],
      reason: 'Chia theo FE / BE',
    });

    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');
    expect(event.proposal.type).toBe('create_cards');
    expect(event.proposal.reason).toBe('Chia theo FE / BE');
    expect(event.proposal.items).toHaveLength(2);
    expect(event.proposal.items?.[1]).toEqual(
      expect.objectContaining({
        key: 'i1',
        type: 'create_card',
        payload: expect.objectContaining({
          boardId: 1,
          title: 'Viết API',
          assigneeUserId: 101,
        }),
      }),
    );
  });

  it('sends the model back when any card has no assigneeUserId', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    const run = tool.run({
      cards: [
        { title: 'Viết API', columnId: 10 },
        { title: 'Dựng màn hình', columnId: 10, assigneeUserId: 101 },
        // Sai tên trường cũng phải bị báo, không được lặng lẽ bỏ qua.
        { title: 'Viết test', columnId: 10, assigneeId: 101 },
        { title: 'Viết tài liệu', columnId: 10, assigneeUserId: null },
      ],
    });
    await expect(run).rejects.toBeInstanceOf(ToolInputError);
    await expect(run).rejects.toThrow(
      /^Item #1, #3, #4: "assigneeUserId" is missing/,
    );
  });

  it('keeps a card unassigned only when the model passes 0', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    const result = await tool.run({
      cards: [
        { title: 'Viết API', columnId: 10, assigneeUserId: 101 },
        { title: 'Viết test', columnId: 10, assigneeUserId: 0 },
      ],
    });

    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');
    const [assigned, unassigned] = event.proposal.items ?? [];
    expect(assigned.fields).toContainEqual(
      expect.objectContaining({ key: 'assignee', after: 'Lan' }),
    );
    expect(unassigned.payload).not.toHaveProperty('assigneeUserId');
    expect(unassigned.fields.map((field) => field.key)).not.toContain(
      'assignee',
    );
    expect(result.content).toContain('Cards #2 have NO assignee');
  });

  it('does not warn about assignees when every card has one', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    const result = await tool.run({
      cards: [{ title: 'Viết API', columnId: 10, assigneeUserId: 101 }],
    });
    expect(result.content).not.toContain('NO assignee');
  });

  it('points at the failing row so the model can fix it', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    await expect(
      tool.run({
        cards: [
          { title: 'Hợp lệ', columnId: 10, assigneeUserId: 0 },
          { title: 'x', columnId: 10, assigneeUserId: 0 },
        ],
      }),
    ).rejects.toThrow(/^Item #2: "title" must be 3–50 characters/);
  });

  it('rejects duplicate titles and too many cards', async () => {
    const tool = createProposeCreateCardsTool(buildContext());
    await expect(
      tool.run({
        cards: [
          { title: 'Viết API', columnId: 10, assigneeUserId: 0 },
          { title: 'viết api', columnId: 10, assigneeUserId: 0 },
        ],
      }),
    ).rejects.toThrow(/Item #2: duplicate title/);

    const many = Array.from({ length: MAX_BULK_CREATE + 1 }, (_, i) => ({
      title: `Task số ${i + 1}`,
      columnId: 10,
    }));
    await expect(tool.run({ cards: many })).rejects.toThrow(/at most 20/);
  });
});

describe('propose_update_cards (bulk)', () => {
  it('diffs every card and keeps the card summary per item', async () => {
    const tool = createProposeUpdateCardsTool(buildContext());
    const result = await tool.run({
      updates: [{ cardCode: 'BL-12', changes: { dueDate: '2026-10-31' } }],
    });

    const event = result.events?.[0];
    if (event?.type !== 'proposal') throw new Error('expected proposal');
    expect(event.proposal.type).toBe('update_cards');
    expect(event.proposal.items?.[0]).toEqual(
      expect.objectContaining({
        type: 'update_card',
        payload: { cardId: 12, changes: { dueDate: '2026-10-31' } },
        card: expect.objectContaining({ cardCode: 'BL-12' }),
        fields: [
          expect.objectContaining({ key: 'dueDate', after: '2026-10-31' }),
        ],
      }),
    );
  });

  it('rejects the same card twice', async () => {
    const tool = createProposeUpdateCardsTool(buildContext());
    await expect(
      tool.run({
        updates: [
          { cardCode: 'BL-12', changes: { priority: 1 } },
          { cardCode: 'BL-12', changes: { dueDate: '2026-10-31' } },
        ],
      }),
    ).rejects.toThrow(/Item #2: BL-12 appears twice/);
  });
});
