import { NotificationType } from '@prisma/client';
import {
  EmailRenderInput,
  buildNotificationLink,
  escapeHtml,
  renderDigestEmail,
  renderEmail,
} from './notification-email.template';

const ctx = { frontendUrl: 'http://localhost:3000', appName: 'Taskboardly' };

const input = (
  type: NotificationType,
  payload: Record<string, unknown>,
  over: Partial<EmailRenderInput> = {},
): EmailRenderInput => ({
  type,
  payload: payload as unknown as EmailRenderInput['payload'],
  boardId: 1,
  cardId: 5,
  invitationId: null,
  createdAt: new Date('2026-01-01T00:00:00Z'),
  ...over,
});

const basePayload = {
  boardTitle: 'PIPC Board',
  boardCode: 'PIPC',
  cardCode: 'PIPC-1',
  cardTitle: 'Card',
  actorDisplayName: 'Member',
  changedFields: ['title'],
  fromColumn: 'To Do',
  toColumn: 'Doing',
  commentExcerpt: 'hi',
  role: 'PM',
  invitationToken: 'tok en',
  oldRole: 'MEMBER',
  newRole: 'PM',
  dueDate: '2026-10-01',
  daysOverdue: 3,
};

describe('notification-email.template', () => {
  describe('escapeHtml', () => {
    it('should escape the five HTML characters and stringify primitives', () => {
      expect(escapeHtml('<a href="x">&\'</a>')).toBe(
        '&lt;a href=&quot;x&quot;&gt;&amp;&#39;&lt;/a&gt;',
      );
      expect(escapeHtml(null)).toBe('');
      expect(escapeHtml(undefined)).toBe('');
      expect(escapeHtml(123)).toBe('123');
      expect(escapeHtml({ a: 1 })).toBe('{&quot;a&quot;:1}');
    });
  });

  describe('buildNotificationLink', () => {
    it('should build the invitation, card and board links', () => {
      expect(
        buildNotificationLink(
          input(NotificationType.BOARD_INVITED, basePayload),
          ctx,
        ),
      ).toBe('http://localhost:3000/invitations/tok%20en');
      expect(
        buildNotificationLink(
          input(NotificationType.CARD_ASSIGNED, basePayload),
          ctx,
        ),
      ).toBe('http://localhost:3000/project/1/issues/PIPC-1');
      expect(
        buildNotificationLink(
          input(NotificationType.CARD_ASSIGNED, {
            ...basePayload,
            cardCode: '',
          }),
          ctx,
        ),
      ).toBe('http://localhost:3000/project/1/issues/5');
      expect(
        buildNotificationLink(
          input(NotificationType.MEMBER_ROLE_CHANGED, basePayload, {
            cardId: null,
          }),
          ctx,
        ),
      ).toBe('http://localhost:3000/project/1/issues');
      expect(
        buildNotificationLink(
          input(NotificationType.MEMBER_ROLE_CHANGED, basePayload, {
            boardId: null,
            cardId: null,
          }),
          ctx,
        ),
      ).toBeNull();
    });
  });

  describe('renderEmail', () => {
    it.each(Object.values(NotificationType))(
      'should render %s without undefined and with the footer link',
      (type) => {
        const email = renderEmail(input(type, basePayload), ctx);

        expect(email.subject.startsWith('[Taskboardly] ')).toBe(true);
        expect(email.subject.includes('undefined')).toBe(false);
        expect(email.html.includes('undefined')).toBe(false);
        expect(email.html).toContain('/settings?tab=notifications');
      },
    );

    it('should escape user data in the html', () => {
      const email = renderEmail(
        input(NotificationType.CARD_ASSIGNED, {
          ...basePayload,
          cardTitle: '<img src=x onerror=alert(1)>',
          commentExcerpt: `"quoted" 'single'`,
        }),
        ctx,
      );

      expect(email.html).toContain('&lt;img');
      expect(email.html.includes('<img')).toBe(false);
    });

    it('should fall back to a generic actor when actorDisplayName is missing', () => {
      const email = renderEmail(
        input(NotificationType.COMMENT_MENTIONED, {
          ...basePayload,
          actorDisplayName: undefined,
        }),
        ctx,
      );

      expect(email.html).toContain('Ai đó');
    });

    it('should omit the button when there is no link', () => {
      const email = renderEmail(
        input(NotificationType.INVITATION_ACCEPTED, basePayload, {
          boardId: null,
          cardId: null,
        }),
        ctx,
      );

      expect(email.html.includes('Mở trong Taskboardly')).toBe(false);
    });
  });

  describe('renderDigestEmail', () => {
    it('should render zero items without throwing', () => {
      const email = renderDigestEmail([], ctx);

      expect(email.subject).toContain('0 thông báo');
    });

    it('should cap at 50 rows and mention the rest, grouped by board in order', () => {
      const inputs = Array.from({ length: 60 }, (_, i) =>
        input(NotificationType.CARD_UPDATED, {
          ...basePayload,
          boardTitle: i < 30 ? 'Board A' : 'Board B',
          cardCode: `C-${i}`,
        }),
      );

      const email = renderDigestEmail(inputs, ctx);

      expect((email.html.match(/<li/g) ?? []).length).toBe(50);
      expect(email.html).toContain('và 10 thông báo khác');
      expect(email.html.indexOf('Board A')).toBeLessThan(
        email.html.indexOf('Board B'),
      );
      expect(email.html).toContain('http://localhost:3000/notifications');
      expect(email.subject).toBe('[Taskboardly] Bạn có 60 thông báo chưa đọc');
    });
  });
});
