import { BlockRecorder } from './block-recorder';
import { titleFromContent } from './ai-conversations.service';
import { AiProposal } from './ai-stream-event';

const proposal: AiProposal = {
  id: 'p_abc123',
  type: 'create_card',
  payload: { boardId: 1, columnId: 10, title: 'Export CSV' },
  fields: [{ key: 'title', label: 'title', after: 'Export CSV' }],
};

describe('BlockRecorder', () => {
  it('rebuilds the same block list the UI shows while streaming', () => {
    const recorder = new BlockRecorder();
    recorder.record({ type: 'conversation', id: 1, title: 'x', isNew: true });
    recorder.record({ type: 'token', text: 'Có ' });
    recorder.record({ type: 'token', text: '3 card.' });
    recorder.record({
      type: 'tool_start',
      id: 't1',
      name: 'search_cards',
      label: 'Đang tìm card…',
    });
    recorder.record({
      type: 'tool_result',
      id: 't1',
      name: 'search_cards',
      ok: true,
      summary: '3 card',
    });
    recorder.record({ type: 'cards', items: [], total: 3 });
    recorder.record({ type: 'proposal', proposal });
    recorder.record({ type: 'token', text: 'Xác nhận nhé.' });
    recorder.record({
      type: 'done',
      usage: {
        inputTokens: 1,
        outputTokens: 1,
        cacheReadTokens: 0,
        iterations: 1,
      },
    });

    expect(recorder.hasContent).toBe(true);
    expect(recorder.toBlocks()).toEqual([
      { kind: 'text', text: 'Có 3 card.' },
      {
        kind: 'tool',
        id: 't1',
        name: 'search_cards',
        label: 'Đang tìm card…',
        status: 'ok',
        summary: '3 card',
      },
      { kind: 'cards', items: [], total: 3 },
      { kind: 'proposal', state: { proposal, status: 'pending' } },
      { kind: 'text', text: 'Xác nhận nhé.' },
    ]);
    expect(recorder.text()).toBe('Có 3 card.\nXác nhận nhé.');
  });

  it('marks tools still running at the end (abort/error) as failed', () => {
    const recorder = new BlockRecorder();
    recorder.record({
      type: 'tool_start',
      id: 't1',
      name: 'get_card',
      label: 'Đang đọc card…',
    });
    recorder.record({ type: 'error', code: 'INTERNAL_ERROR', message: 'x' });

    expect(recorder.toBlocks()).toEqual([
      expect.objectContaining({ kind: 'tool', status: 'error' }),
      { kind: 'error', code: 'INTERNAL_ERROR', message: 'x' },
    ]);
    expect(recorder.text()).toBe('');
  });
});

describe('titleFromContent', () => {
  it('uses the first non-empty line, collapsed and truncated', () => {
    expect(titleFromContent('\n\n  Card nào   quá hạn?\nchi tiết')).toBe(
      'Card nào quá hạn?',
    );
    expect(titleFromContent('a'.repeat(200))).toHaveLength(120);
    expect(titleFromContent('   ')).toBe('New chat');
  });
});
