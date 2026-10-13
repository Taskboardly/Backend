import { NoopEmailNotifier } from './noop-email-notifier';
import { NoopNotificationPublisher } from './noop-notification-publisher';
import { makeNotificationRecord } from '../../../../test/factories/notification.factory';

describe('noop ports', () => {
  it('should resolve every NoopNotificationPublisher method without throwing', async () => {
    const publisher = new NoopNotificationPublisher();

    await expect(
      publisher.publishNew(2, {
        id: 1,
        type: 'CARD_ASSIGNED',
        actor: null,
        boardId: 1,
        cardId: 1,
        commentId: null,
        invitationId: null,
        payload: {
          boardTitle: 'B',
          boardCode: 'B',
          cardCode: 'B-1',
          cardTitle: 'c',
        },
        readAt: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      }),
    ).resolves.toBeUndefined();
    await expect(publisher.publishUnreadCount(2, 3)).resolves.toBeUndefined();
    await expect(
      publisher.disconnectUser(2, 'LOGGED_OUT'),
    ).resolves.toBeUndefined();
  });

  it('should resolve NoopEmailNotifier.notify without throwing', async () => {
    const notifier = new NoopEmailNotifier();

    await expect(
      notifier.notify(makeNotificationRecord()),
    ).resolves.toBeUndefined();
  });
});
