import { AiMessageBlock, AiStreamEvent } from './ai-stream-event';

/**
 * Gom các event stream thành danh sách block để lưu vào `ai_messages.blocks`.
 * Logic giống hệt FE (`use-ai-chat.ts`) để khi tải lại lịch sử, UI render y
 * như lúc stream.
 */
export class BlockRecorder {
  private readonly blocks: AiMessageBlock[] = [];

  record(event: AiStreamEvent): void {
    const last = this.blocks[this.blocks.length - 1];

    switch (event.type) {
      case 'token':
        if (last && last.kind === 'text') {
          last.text += event.text;
        } else {
          this.blocks.push({ kind: 'text', text: event.text });
        }
        break;
      case 'tool_start':
        this.blocks.push({
          kind: 'tool',
          id: event.id,
          name: event.name,
          label: event.label,
          status: 'running',
        });
        break;
      case 'tool_result': {
        const block = this.blocks.find(
          (item) => item.kind === 'tool' && item.id === event.id,
        );
        if (block && block.kind === 'tool') {
          block.status = event.ok ? 'ok' : 'error';
          block.summary = event.summary;
        }
        break;
      }
      case 'cards':
        this.blocks.push({
          kind: 'cards',
          items: event.items,
          total: event.total,
        });
        break;
      case 'proposal':
        this.blocks.push({
          kind: 'proposal',
          state: { proposal: event.proposal, status: 'pending' },
        });
        break;
      case 'error':
        this.blocks.push({
          kind: 'error',
          code: event.code,
          message: event.message,
        });
        break;
      case 'conversation':
      case 'done':
      case 'ui_action':
        break;
    }
  }

  get hasContent(): boolean {
    return this.blocks.length > 0;
  }

  /** Text thuần — dùng làm history gửi lại model ở lượt sau. */
  text(): string {
    return this.blocks
      .filter(
        (block): block is Extract<AiMessageBlock, { kind: 'text' }> =>
          block.kind === 'text',
      )
      .map((block) => block.text)
      .join('\n')
      .trim();
  }

  toBlocks(): AiMessageBlock[] {
    // Tool còn "running" khi kết thúc (abort/lỗi) → đánh dấu lỗi.
    return this.blocks.map((block) =>
      block.kind === 'tool' && block.status === 'running'
        ? { ...block, status: 'error' as const }
        : block,
    );
  }
}
