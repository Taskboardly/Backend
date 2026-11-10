import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { GetBoardDetailQueryDto } from './board.dto';

// Giống ValidationPipe toàn cục ở main.ts: tham số lạ trên query bị từ chối.
const VALIDATOR_OPTIONS = { whitelist: true, forbidNonWhitelisted: true };

describe('GetBoardDetailQueryDto', () => {
  it('should accept issueTypeId from the query string and convert it to a number', async () => {
    const dto = plainToInstance(GetBoardDetailQueryDto, { issueTypeId: '8' });

    const errors = await validate(dto, VALIDATOR_OPTIONS);

    expect(errors).toHaveLength(0);
    expect(dto.issueTypeId).toBe(8);
  });

  it('should accept both filters together', async () => {
    const dto = plainToInstance(GetBoardDetailQueryDto, {
      assigneeUserId: '7',
      issueTypeId: '8',
    });

    const errors = await validate(dto, VALIDATOR_OPTIONS);

    expect(errors).toHaveLength(0);
    expect(dto).toMatchObject({ assigneeUserId: 7, issueTypeId: 8 });
  });

  it('should pass with no filters', async () => {
    const dto = plainToInstance(GetBoardDetailQueryDto, {});

    const errors = await validate(dto, VALIDATOR_OPTIONS);

    expect(errors).toHaveLength(0);
  });

  it.each(['0', '-1', '1.5', 'abc'])(
    'should reject issueTypeId=%s',
    async (issueTypeId) => {
      const dto = plainToInstance(GetBoardDetailQueryDto, { issueTypeId });

      const errors = await validate(dto, VALIDATOR_OPTIONS);

      expect(errors.map((error) => error.property)).toContain('issueTypeId');
    },
  );

  it('should still reject unknown query params', async () => {
    const dto = plainToInstance(GetBoardDetailQueryDto, { versionId: '1' });

    const errors = await validate(dto, VALIDATOR_OPTIONS);

    expect(errors.map((error) => error.property)).toContain('versionId');
  });
});
