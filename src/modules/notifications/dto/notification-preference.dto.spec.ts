import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { NotificationChannel, NotificationType } from '@prisma/client';
import { UpdatePreferencesDto } from './notification-preference.dto';

const validateDto = async (payload: object) => {
  const instance = plainToInstance(UpdatePreferencesDto, payload);
  return validate(instance, { whitelist: true, forbidNonWhitelisted: true });
};

const item = (over: Record<string, unknown> = {}) => ({
  type: NotificationType.CARD_UPDATED,
  channel: NotificationChannel.EMAIL,
  enabled: true,
  ...over,
});

const allPairs = () =>
  Object.values(NotificationType).flatMap((type) =>
    Object.values(NotificationChannel)
      .filter(
        (channel) =>
          !(
            type === NotificationType.BOARD_INVITED &&
            channel === NotificationChannel.EMAIL
          ),
      )
      .map((channel) => ({ type, channel, enabled: true })),
  );

describe('UpdatePreferencesDto', () => {
  it('should accept one item and the full set of 17 items', async () => {
    expect(await validateDto({ items: [item()] })).toHaveLength(0);
    expect(allPairs()).toHaveLength(17);
    expect(await validateDto({ items: allPairs() })).toHaveLength(0);
  });

  it.each([
    ['no items', { items: [] }],
    ['20 items', { items: [...allPairs(), item()] }],
    ['unknown type', { items: [item({ type: 'FOO' })] }],
    ['unknown channel', { items: [item({ channel: 'SMS' })] }],
    ['string enabled', { items: [item({ enabled: 'true' })] }],
    [
      'missing enabled',
      {
        items: [
          {
            type: NotificationType.CARD_UPDATED,
            channel: NotificationChannel.EMAIL,
          },
        ],
      },
    ],
    ['extra field in item', { items: [item({ foo: 1 })] }],
    ['items not an array', { items: 'x' }],
    ['extra body field', { items: [item()], extra: 1 }],
    ['empty body', {}],
  ])('should reject %s', async (_label, payload) => {
    expect((await validateDto(payload)).length).toBeGreaterThan(0);
  });
});
