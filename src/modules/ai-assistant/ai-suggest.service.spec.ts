import { BoardMemberRole } from '@prisma/client';
import { BusinessException } from '@common/exceptions/business.exception';
import {
  AiSuggestService,
  hasAnySuggestion,
  sanitizeSuggestion,
} from './ai-suggest.service';
import { AiBoardContext } from './board-context.service';
import { SUGGEST_FIELDS } from './dto/ai-suggest.dto';

const board: AiBoardContext = {
  id: 1,
  title: 'Demo',
  boardCode: 'BL',
  description: null,
  columns: [],
  members: [
    {
      userId: 101,
      displayName: 'Lan',
      email: 'lan@x.test',
      role: BoardMemberRole.MEMBER,
    },
    {
      userId: 102,
      displayName: 'Khách',
      email: 'g@x.test',
      role: BoardMemberRole.GUEST,
    },
  ],
  issueTypes: [{ id: 7, name: 'Bug' }],
  versions: [],
};
const ALL = [...SUGGEST_FIELDS];

describe('sanitizeSuggestion', () => {
  it('keeps values that exist on the board, accepting numeric strings', () => {
    expect(
      sanitizeSuggestion(
        board,
        {
          issueTypeId: '7',
          priority: 3,
          assigneeUserId: 101,
          estimatedHours: '2,5',
          description: '  ## Mục tiêu\nSửa lỗi  ',
          reasoning: 'Giống BL-3',
        },
        ALL,
      ),
    ).toEqual({
      issueTypeId: 7,
      priority: 3,
      assigneeUserId: 101,
      estimatedHours: '2.5',
      description: '## Mục tiêu\nSửa lỗi',
      reasoning: 'Giống BL-3',
    });
  });

  it('drops ids from outside the board, guests and out-of-range values', () => {
    const result = sanitizeSuggestion(
      board,
      {
        issueTypeId: 99,
        priority: 5,
        assigneeUserId: 102,
        estimatedHours: 900,
      },
      ALL,
    );
    expect(result).toMatchObject({
      issueTypeId: null,
      priority: null,
      assigneeUserId: null,
      estimatedHours: null,
      description: null,
    });
  });

  it('returns only the requested fields and survives junk output', () => {
    const result = sanitizeSuggestion(
      board,
      { issueTypeId: 7, description: 'Mô tả' },
      ['description'],
    );
    expect(result.issueTypeId).toBeNull();
    expect(result.description).toBe('Mô tả');
    expect(sanitizeSuggestion(board, 'not an object', ALL).reasoning).toBe('');
  });
});

describe('hasAnySuggestion', () => {
  it('ignores reasoning-only output', () => {
    expect(
      hasAnySuggestion(sanitizeSuggestion(board, { reasoning: 'x' }, ALL)),
    ).toBe(false);
    expect(
      hasAnySuggestion(sanitizeSuggestion(board, { priority: 2 }, ALL)),
    ).toBe(true);
  });
});

describe('AiSuggestService.suggestCard', () => {
  const user = { userId: 101 } as never;
  const dto = { boardId: 1, title: 'Sửa lỗi đăng nhập' };

  const build = (outputs: unknown[]) => {
    const generateStructured = jest.fn();
    outputs.forEach((data, index) =>
      generateStructured.mockResolvedValueOnce({
        data,
        model: index === 0 ? 'light' : 'main',
        usage: {},
      }),
    );
    const service = new AiSuggestService(
      { card: { findMany: jest.fn().mockResolvedValue([]) } } as never,
      { ensureRole: jest.fn() } as never,
      {
        load: jest.fn().mockResolvedValue(board),
        doneColumnIds: jest.fn().mockReturnValue([]),
      } as never,
      {
        search: jest.fn().mockResolvedValue({ results: [] }),
        findDuplicates: jest
          .fn()
          .mockResolvedValue({ results: [], method: 'keyword' }),
      } as never,
      { isConfigured: () => true, generateStructured } as never,
      { consume: jest.fn() } as never,
    );
    return { service, generateStructured };
  };

  it('uses the light model when it returns values', async () => {
    const { service, generateStructured } = build([
      { priority: 3, reasoning: 'Gấp' },
    ]);
    const result = await service.suggestCard(user, dto);
    expect(result.suggestion.priority).toBe(3);
    expect(result.model).toBe('light');
    expect(generateStructured).toHaveBeenCalledTimes(1);
    expect(generateStructured.mock.calls[0][0].light).toBe(true);
  });

  it('retries on the main model when the light one returns only reasoning', async () => {
    const { service, generateStructured } = build([
      { reasoning: 'Ước tính 8 giờ' },
      { estimatedHours: '8', reasoning: 'Ước tính 8 giờ' },
    ]);
    const result = await service.suggestCard(user, dto);
    expect(result.suggestion.estimatedHours).toBe('8');
    expect(result.model).toBe('main');
    expect(generateStructured.mock.calls[1][0].light).toBe(false);
  });

  it('fails loudly instead of returning an empty suggestion', async () => {
    const { service, generateStructured } = build([
      { reasoning: 'a' },
      { reasoning: 'b' },
    ]);
    await expect(service.suggestCard(user, dto)).rejects.toBeInstanceOf(
      BusinessException,
    );
    expect(generateStructured).toHaveBeenCalledTimes(2);
  });
});
