import { BoardMemberRole } from '@prisma/client';
import { PrismaService } from '@database/prisma/prisma.service';
import { StorageService } from '@shared/storage/storage.service';
import {
  AiBoardContext,
  AiBoardContextService,
} from '../board-context.service';
import { CardSimilarityService } from '../similarity/card-similarity.service';

export interface AiToolContext {
  boardId: number;
  userId: number;
  role: BoardMemberRole;
  canWrite: boolean;
  /** Chỉ ADMIN / PM mới được đề xuất xoá card. */
  canDelete: boolean;
  board: AiBoardContext;
  /** YYYY-MM-DD theo giờ server. */
  today: string;
  prisma: PrismaService;
  boardContext: AiBoardContextService;
  similarity: CardSimilarityService;
  storage: StorageService;
}

/** Lỗi do model truyền input sai — trả về cho model để nó tự sửa. */
export class ToolInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ToolInputError';
  }
}

export const asRecord = (input: unknown): Record<string, unknown> => {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new ToolInputError('Tool input must be a JSON object.');
  }
  return input as Record<string, unknown>;
};

export const optionalInt = (
  value: unknown,
  field: string,
): number | undefined => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed)) {
    throw new ToolInputError(`"${field}" must be an integer.`);
  }
  return parsed;
};

export const requiredInt = (value: unknown, field: string): number => {
  const parsed = optionalInt(value, field);
  if (parsed === undefined) {
    throw new ToolInputError(`"${field}" is required.`);
  }
  return parsed;
};

export const optionalIntArray = (
  value: unknown,
  field: string,
): number[] | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (!Array.isArray(value)) {
    throw new ToolInputError(`"${field}" must be an array of integers.`);
  }
  const parsed = value.map((item) => optionalInt(item, field));
  return parsed.filter((item): item is number => item !== undefined);
};

export const optionalString = (
  value: unknown,
  field: string,
  maxLength = 10_000,
): string | undefined => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== 'string') {
    throw new ToolInputError(`"${field}" must be a string.`);
  }
  if (value.length > maxLength) {
    throw new ToolInputError(
      `"${field}" is too long (max ${maxLength} characters).`,
    );
  }
  return value;
};

export const optionalBool = (value: unknown, field: string): boolean => {
  if (value === undefined || value === null) {
    return false;
  }
  if (typeof value !== 'boolean') {
    throw new ToolInputError(`"${field}" must be a boolean.`);
  }
  return value;
};

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const optionalDate = (
  value: unknown,
  field: string,
): string | undefined => {
  const text = optionalString(value, field, 10);
  if (text === undefined || text === '') {
    return undefined;
  }
  if (!DATE_PATTERN.test(text) || Number.isNaN(new Date(text).getTime())) {
    throw new ToolInputError(`"${field}" must be a date in YYYY-MM-DD format.`);
  }
  return text;
};

const HOURS_PATTERN = /^[0-9]+([.,][0-9]*)?$/;

export const optionalHours = (
  value: unknown,
  field: string,
): string | undefined => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  const text = typeof value === 'number' ? String(value) : value;
  if (
    typeof text !== 'string' ||
    !HOURS_PATTERN.test(text) ||
    text.length > 32
  ) {
    throw new ToolInputError(`"${field}" must be a number like "4" or "2.5".`);
  }
  return text;
};

export const PRIORITY_LABELS: Record<number, string> = {
  1: 'LOW',
  2: 'MEDIUM',
  3: 'HIGH',
};

export const priorityLabel = (
  value: number | null | undefined,
): string | null =>
  value == null ? null : (PRIORITY_LABELS[value] ?? String(value));

export const optionalPriority = (
  value: unknown,
  field: string,
): number | undefined => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (typeof value === 'string') {
    const key = value.trim().toUpperCase();
    const match = Object.entries(PRIORITY_LABELS).find(
      ([, label]) => label === key,
    );
    if (match) {
      return Number(match[0]);
    }
  }
  const parsed = optionalInt(value, field);
  if (parsed === undefined || !PRIORITY_LABELS[parsed]) {
    throw new ToolInputError(
      `"${field}" must be 1 (LOW), 2 (MEDIUM) or 3 (HIGH).`,
    );
  }
  return parsed;
};

/** Giới hạn độ dài text đưa vào prompt để tránh phình context. */
export const truncate = (value: string | null | undefined, max: number) => {
  if (!value) {
    return value ?? null;
  }
  return value.length > max ? `${value.slice(0, max)}…` : value;
};

export const resolveColumn = (ctx: AiToolContext, columnId: number) => {
  const column = ctx.board.columns.find((item) => item.id === columnId);
  if (!column) {
    throw new ToolInputError(
      `columnId ${columnId} does not belong to this board. Valid columns: ${ctx.board.columns
        .map((item) => `${item.id}=${item.title}`)
        .join(', ')}.`,
    );
  }
  return column;
};

export const resolveMember = (ctx: AiToolContext, userId: number) => {
  const member = ctx.board.members.find((item) => item.userId === userId);
  if (!member) {
    throw new ToolInputError(
      `assigneeUserId ${userId} is not a member of this board. Valid members: ${ctx.board.members
        .map((item) => `${item.userId}=${item.displayName}`)
        .join(', ')}.`,
    );
  }
  return member;
};

export const resolveIssueType = (ctx: AiToolContext, issueTypeId: number) => {
  const issueType = ctx.board.issueTypes.find(
    (item) => item.id === issueTypeId,
  );
  if (!issueType) {
    throw new ToolInputError(
      `issueTypeId ${issueTypeId} does not belong to this board.`,
    );
  }
  return issueType;
};

export const resolveVersion = (ctx: AiToolContext, versionId: number) => {
  const version = ctx.board.versions.find((item) => item.id === versionId);
  if (!version) {
    throw new ToolInputError(
      `versionId ${versionId} does not belong to this board.`,
    );
  }
  return version;
};
