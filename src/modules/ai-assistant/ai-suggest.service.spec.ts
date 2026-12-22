import { BoardMemberRole } from '@prisma/client';
import { sanitizeSuggestion } from './ai-suggest.service';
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
