import { Injectable, Logger } from '@nestjs/common';
import {
  EventEmitter2,
  EventEmitterModule,
  EventEmitterReadinessWatcher,
  OnEvent,
} from '@nestjs/event-emitter';
import { Test } from '@nestjs/testing';
import {
  NOTIFICATION_EVENT_EMITTER_OPTIONS,
  NOTIFICATION_EVENTS,
  emitNotificationEvent,
} from './notification-events';

const assignedPayload = {
  card: {
    cardId: 1,
    boardId: 1,
    cardCode: 'BLB-1',
    title: 'Card',
    columnId: 1,
    assigneeUserId: 2,
    createdByUserId: 3,
  },
  actorUserId: 3,
  assigneeUserId: 2,
};

describe('notification-events', () => {
  it('should keep the emitter options in sync with the README contract', () => {
    expect(NOTIFICATION_EVENT_EMITTER_OPTIONS).toEqual({
      wildcard: false,
      delimiter: '.',
      maxListeners: 20,
      verboseMemoryLeak: true,
      ignoreErrors: true,
    });
  });

  it('should declare 10 distinct event names', () => {
    const values = Object.values(NOTIFICATION_EVENTS);

    expect(values).toHaveLength(10);
    expect(new Set(values).size).toBe(10);
  });

  describe('emitNotificationEvent', () => {
    let emitter: EventEmitter2;

    beforeEach(() => {
      emitter = new EventEmitter2(NOTIFICATION_EVENT_EMITTER_OPTIONS);
    });

    it('should return false when no listener is registered', () => {
      expect(
        emitNotificationEvent(
          emitter,
          NOTIFICATION_EVENTS.CARD_ASSIGNED,
          assignedPayload,
        ),
      ).toBe(false);
    });

    it('should deliver the payload to a registered listener and return true', () => {
      const listener = jest.fn();
      emitter.on(NOTIFICATION_EVENTS.CARD_ASSIGNED, listener);

      const delivered = emitNotificationEvent(
        emitter,
        NOTIFICATION_EVENTS.CARD_ASSIGNED,
        assignedPayload,
      );

      expect(delivered).toBe(true);
      expect(listener).toHaveBeenCalledWith(assignedPayload);
    });

    it('should swallow a synchronous listener error, log it and return false', () => {
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      emitter.on(NOTIFICATION_EVENTS.CARD_ASSIGNED, () => {
        throw new Error('boom');
      });

      expect(() =>
        emitNotificationEvent(
          emitter,
          NOTIFICATION_EVENTS.CARD_ASSIGNED,
          assignedPayload,
        ),
      ).not.toThrow();
      expect(
        emitNotificationEvent(
          emitter,
          NOTIFICATION_EVENTS.CARD_ASSIGNED,
          assignedPayload,
        ),
      ).toBe(false);
      expect(errorSpy).toHaveBeenCalled();
      errorSpy.mockRestore();
    });
  });

  describe('EventEmitterModule smoke', () => {
    @Injectable()
    class ThrowingListener {
      calls = 0;

      @OnEvent(NOTIFICATION_EVENTS.CARD_ASSIGNED)
      handle(): void {
        this.calls += 1;
        throw new Error('boom');
      }
    }

    it('should not propagate a throwing @OnEvent listener to the emitter', async () => {
      // Nest wrapper (suppressErrors) log lỗi listener qua Logger('Event'); tắt để output sạch.
      const errorSpy = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const moduleRef = await Test.createTestingModule({
        imports: [
          EventEmitterModule.forRoot(NOTIFICATION_EVENT_EMITTER_OPTIONS),
        ],
        providers: [ThrowingListener],
      }).compile();
      await moduleRef.init();
      await moduleRef.get(EventEmitterReadinessWatcher).waitUntilReady();
      const emitter = moduleRef.get(EventEmitter2);
      const listener = moduleRef.get(ThrowingListener);

      const delivered = emitNotificationEvent(
        emitter,
        NOTIFICATION_EVENTS.CARD_ASSIGNED,
        assignedPayload,
      );
      await new Promise((resolve) => setImmediate(resolve));

      expect(delivered).toBe(true);
      expect(listener.calls).toBe(1);
      await moduleRef.close();
      errorSpy.mockRestore();
    });
  });
});
