/**
 * Các event đẩy xuống FE qua SSE (`event: <type>` + `data: <json>`).
 * FE render UI có cấu trúc từ các event này thay vì chỉ markdown.
 */

export type AiCardSummary = {
  id: number;
  cardCode: string;
  title: string;
  priority: number | null;
  column: { id: number; title: string; statusColor: string };
  assignee: { id: number; displayName: string; avatar: string | null } | null;
  issueType: { id: number; name: string } | null;
  version: { id: number; name: string } | null;
  startDate: string | null;
  dueDate: string | null;
  isOverdue: boolean;
  isDone: boolean;
};

export type AiProposalType =
  | 'create_card'
  | 'update_card'
  | 'delete_card'
  /** Hàng loạt: chi tiết nằm trong `items`, mỗi item áp dụng như một đề xuất lẻ. */
  | 'create_cards'
  | 'update_cards';

export type AiProposalField = {
  key: string;
  label: string;
  before?: string | null;
  after?: string | null;
};

/** Một dòng trong đề xuất hàng loạt. */
export type AiProposalItem = {
  /** Khoá ổn định trong đề xuất (i0, i1…). */
  key: string;
  type: 'create_card' | 'update_card';
  payload: Record<string, unknown>;
  card?: AiCardSummary;
  fields: AiProposalField[];
};

export type AiProposalItemResult = {
  key: string;
  status: 'applied' | 'failed' | 'skipped';
  cardId?: number;
  cardCode?: string;
  error?: string;
};

export type AiProposal = {
  id: string;
  type: AiProposalType;
  /** Payload FE gửi thẳng vào REST hiện có khi user bấm "Áp dụng". */
  payload: Record<string, unknown>;
  /** Card đang bị tác động (update/delete). */
  card?: AiCardSummary;
  /** Các field hiển thị cho người dùng duyệt (đã resolve tên cột/người…). */
  fields: AiProposalField[];
  /** Chỉ có ở đề xuất hàng loạt (`create_cards` / `update_cards`). */
  items?: AiProposalItem[];
  reason?: string;
};

export type AiUsage = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  iterations: number;
};

export type AiProposalStatus =
  | 'pending'
  | 'applying'
  | 'applied'
  | 'cancelled'
  | 'failed';

export type AiProposalState = {
  proposal: AiProposal;
  status: AiProposalStatus;
  resultCardId?: number;
  resultCardCode?: string;
  error?: string;
  /** Kết quả từng dòng của đề xuất hàng loạt. */
  itemResults?: AiProposalItemResult[];
};

/** Block UI lưu trong `ai_messages.blocks` — FE render lại y hệt lúc stream. */
export type AiMessageBlock =
  /** File kèm tin nhắn của người dùng (chỉ phần chữ). */
  | { kind: 'file'; name: string; text: string }
  | { kind: 'text'; text: string }
  | {
      kind: 'tool';
      id: string;
      name: string;
      label: string;
      status: 'running' | 'ok' | 'error';
      summary?: string;
    }
  | { kind: 'cards'; items: AiCardSummary[]; total: number }
  | { kind: 'proposal'; state: AiProposalState }
  | { kind: 'error'; code: string; message: string };

export type AiUiLanguage = 'vi' | 'en';

/**
 * Hành động phía client (không lưu vào lịch sử): FE nhận và tự thực hiện,
 * vd đổi ngôn ngữ giao diện.
 */
export type AiUiAction = { action: 'set_language'; language: AiUiLanguage };

export type AiStreamEvent =
  | { type: 'conversation'; id: number; title: string; isNew: boolean }
  | ({ type: 'ui_action' } & AiUiAction)
  | { type: 'token'; text: string }
  | { type: 'tool_start'; id: string; name: string; label: string }
  | {
      type: 'tool_result';
      id: string;
      name: string;
      ok: boolean;
      summary: string;
    }
  | { type: 'cards'; items: AiCardSummary[]; total: number }
  | { type: 'proposal'; proposal: AiProposal }
  | { type: 'done'; usage: AiUsage }
  | { type: 'error'; code: string; message: string };
