import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ListNotificationsQueryDto, MarkAllReadDto } from './notification.dto';

async function validateDto<T extends object>(
  cls: new () => T,
  payload: object,
): Promise<{ instance: T; errors: Awaited<ReturnType<typeof validate>> }> {
  const instance = plainToInstance(cls, payload);
  const errors = await validate(instance, {
    whitelist: true,
    forbidNonWhitelisted: true,
  });
  return { instance, errors };
}

const expectValid = async <T extends object>(
  cls: new () => T,
  payload: object,
) => {
  const { errors, instance } = await validateDto(cls, payload);
  expect(errors).toHaveLength(0);
  return instance;
};

const expectInvalid = async <T extends object>(
  cls: new () => T,
  payload: object,
  field?: string,
  constraint?: string,
) => {
  const { errors } = await validateDto(cls, payload);
  expect(errors.length).toBeGreaterThan(0);
  if (field) {
    const error = errors.find((e) => e.property === field);
    expect(error).toBeDefined();
    if (constraint) {
      expect(Object.keys(error?.constraints ?? {})).toContain(constraint);
    }
  }
};

describe('ListNotificationsQueryDto', () => {
  it('should apply defaults when nothing is given', async () => {
    const dto = await expectValid(ListNotificationsQueryDto, {});

    expect(dto.limit).toBe(20);
    expect(dto.unreadOnly).toBe(false);
    expect(dto.cursor).toBeUndefined();
    expect(dto.boardId).toBeUndefined();
  });

  it('should convert a numeric string limit', async () => {
    const dto = await expectValid(ListNotificationsQueryDto, { limit: '5' });

    expect(dto.limit).toBe(5);
  });

  it('should accept the maximum limit of 50', async () => {
    await expectValid(ListNotificationsQueryDto, { limit: '50' });
  });

  it('should reject a limit above 50 with the max constraint', async () => {
    await expectInvalid(
      ListNotificationsQueryDto,
      { limit: '51' },
      'limit',
      'max',
    );
  });

  it.each(['0', 'abc', '', '1.5', '-1'])(
    'should reject limit %j',
    async (limit) => {
      await expectInvalid(ListNotificationsQueryDto, { limit }, 'limit');
    },
  );

  it.each(['true', '1', true])(
    'should read unreadOnly %j as true',
    async (unreadOnly) => {
      const dto = await expectValid(ListNotificationsQueryDto, { unreadOnly });

      expect(dto.unreadOnly).toBe(true);
    },
  );

  it.each(['false', '0', '', 'TRUE', 'yes'])(
    'should read unreadOnly %j as false',
    async (unreadOnly) => {
      const dto = await expectValid(ListNotificationsQueryDto, { unreadOnly });

      expect(dto.unreadOnly).toBe(false);
    },
  );

  it('should treat an empty cursor as absent', async () => {
    const dto = await expectValid(ListNotificationsQueryDto, { cursor: '' });

    expect(dto.cursor).toBeUndefined();
  });

  it('should keep a non-empty cursor string', async () => {
    const dto = await expectValid(ListNotificationsQueryDto, { cursor: 'abc' });

    expect(dto.cursor).toBe('abc');
  });

  it('should reject a cursor longer than 128 characters', async () => {
    await expectInvalid(
      ListNotificationsQueryDto,
      { cursor: 'a'.repeat(129) },
      'cursor',
    );
  });

  it('should reject a numeric cursor', async () => {
    await expectInvalid(ListNotificationsQueryDto, { cursor: 123 }, 'cursor');
  });

  it('should convert a numeric string boardId', async () => {
    const dto = await expectValid(ListNotificationsQueryDto, { boardId: '2' });

    expect(dto.boardId).toBe(2);
  });

  it.each(['0', 'abc'])('should reject boardId %j', async (boardId) => {
    await expectInvalid(ListNotificationsQueryDto, { boardId }, 'boardId');
  });

  it('should reject unknown fields', async () => {
    await expectInvalid(ListNotificationsQueryDto, { foo: '1' });
    await expectInvalid(ListNotificationsQueryDto, { userId: '5' });
  });
});

describe('MarkAllReadDto', () => {
  it('should be valid when empty', async () => {
    await expectValid(MarkAllReadDto, {});
  });

  it('should accept a positive boardId', async () => {
    const dto = await expectValid(MarkAllReadDto, { boardId: 1 });

    expect(dto.boardId).toBe(1);
  });

  it('should treat a null boardId as absent', async () => {
    await expectValid(MarkAllReadDto, { boardId: null });
  });

  it.each([{ boardId: 'x' }, { boardId: 0 }, { extra: 1 }])(
    'should reject %j',
    async (payload) => {
      await expectInvalid(MarkAllReadDto, payload);
    },
  );
});
