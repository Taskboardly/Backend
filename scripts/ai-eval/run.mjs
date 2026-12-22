// Chạy bộ đánh giá trợ lý AI qua API thật (/ai/chat, SSE) và ghi bảng kết quả.
// Cách chạy: xem scripts/ai-eval/README.md
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import prismaPkg from '@prisma/client';
import { loadGroundTruth } from './ground-truth.mjs';
import { buildCases } from './cases.mjs';

const env = process.env;
const BASE = env.EVAL_BASE_URL ?? 'http://localhost:8018/api/v1';
const BOARD_ID = Number(env.EVAL_BOARD_ID);
const LABEL =
  env.EVAL_LABEL ?? `${env.AI_PROVIDER ?? 'ai'}-${env.AI_MODEL ?? 'default'}`;
const DELAY_MS = Number(env.EVAL_DELAY_MS ?? 3000);
const ONLY = env.EVAL_ONLY?.split(',').filter(Boolean);
const LIMIT = Number(env.EVAL_LIMIT ?? 0);
const KEEP = env.EVAL_KEEP_CONVERSATIONS === '1';
const OUT_DIR = join(dirname(fileURLToPath(import.meta.url)), 'results');

if (!BOARD_ID || !env.EVAL_EMAIL || !env.EVAL_PASSWORD) {
  console.error('Thiếu EVAL_BOARD_ID / EVAL_EMAIL / EVAL_PASSWORD');
  process.exit(1);
}

// Giống src/config/database-url.util.ts: .env có thể chỉ khai báo POSTGRES_*.
if (!env.DATABASE_URL) {
  const v = (key, fallback) => env[key]?.trim() || fallback;
  env.DATABASE_URL = `postgresql://${encodeURIComponent(v('POSTGRES_USER', 'postgres'))}:${encodeURIComponent(
    v('POSTGRES_PASSWORD', 'postgres'),
  )}@${v('POSTGRES_HOST', 'localhost')}:${v('POSTGRES_PORT', '5432')}/${v('POSTGRES_DB', 'be_02')}?schema=${v('POSTGRES_SCHEMA', 'public')}`;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let token = null;

async function login() {
  const res = await fetch(`${BASE}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: env.EVAL_EMAIL,
      password: env.EVAL_PASSWORD,
    }),
  });
  if (!res.ok) throw new Error(`Đăng nhập lỗi ${res.status}`);
  token = (await res.json()).item.accessToken;
}

async function api(method, path, body) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && attempt === 0) {
      await login();
      continue;
    }
    return res;
  }
}

/** Gửi một câu hỏi, đọc hết luồng SSE và gom lại những gì cần chấm. */
async function ask(prompt) {
  const started = performance.now();
  const res = await api('POST', '/ai/chat', {
    boardId: BOARD_ID,
    content: prompt,
  });
  const result = {
    text: '',
    tools: [],
    toolErrors: 0,
    cardCodes: [],
    proposals: [],
    usage: null,
    error: null,
    firstTokenMs: null,
    conversationId: null,
  };
  if (!res.ok) {
    result.error = `HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`;
    result.latencyMs = performance.now() - started;
    return result;
  }
  const decoder = new TextDecoder();
  let buffer = '';
  for await (const chunk of res.body) {
    buffer += decoder.decode(chunk, { stream: true });
    let index;
    while ((index = buffer.indexOf('\n\n')) >= 0) {
      const frame = buffer.slice(0, index);
      buffer = buffer.slice(index + 2);
      for (const line of frame.split('\n')) {
        if (!line.startsWith('data:')) continue;
        const event = JSON.parse(line.slice(5));
        switch (event.type) {
          case 'token':
            result.firstTokenMs ??= performance.now() - started;
            result.text += event.text;
            break;
          case 'tool_start':
            result.tools.push(event.name);
            break;
          case 'tool_result':
            if (!event.ok) result.toolErrors += 1;
            break;
          case 'cards':
            result.cardCodes.push(
              ...event.items.map((c) => c.cardCode.toUpperCase()),
            );
            break;
          case 'proposal':
            result.proposals.push(event.proposal);
            break;
          case 'conversation':
            result.conversationId = event.id;
            break;
          case 'done':
            result.usage = event.usage;
            break;
          case 'error':
            result.error = `${event.code}: ${event.message}`;
            break;
        }
      }
    }
  }
  result.latencyMs = performance.now() - started;
  return result;
}

const median = (values) => {
  const list = values.filter((v) => v != null).sort((a, b) => a - b);
  if (list.length === 0) return null;
  const mid = Math.floor(list.length / 2);
  return list.length % 2 ? list[mid] : (list[mid - 1] + list[mid]) / 2;
};
const mean = (values) => {
  const list = values.filter((v) => v != null);
  return list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
};
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');
const sec = (ms) => (ms == null ? '—' : (ms / 1000).toFixed(1));
const int = (n) => (n == null ? '—' : String(Math.round(n)));

function summarize(rows) {
  return {
    cases: rows.length,
    pass: rows.filter((r) => r.pass).length,
    tool: rows.filter((r) => r.toolOk).length,
    answer: rows.filter((r) => r.answerOk).length,
    errors: rows.filter((r) => r.error).length,
    latency: median(rows.map((r) => r.latencyMs)),
    firstToken: median(rows.map((r) => r.firstTokenMs)),
    inputTokens: mean(rows.map((r) => r.inputTokens)),
    outputTokens: mean(rows.map((r) => r.outputTokens)),
    iterations: mean(rows.map((r) => r.iterations)),
  };
}

function toMarkdown(rows, meta) {
  const categories = [...new Set(rows.map((r) => r.category))];
  const line = (name, s) =>
    `| ${name} | ${s.cases} | ${pct(s.pass, s.cases)} | ${pct(s.tool, s.cases)} | ${pct(s.answer, s.cases)} | ${sec(s.latency)} | ${sec(s.firstToken)} | ${int(s.inputTokens)} | ${int(s.outputTokens)} |`;
  const out = [
    `# Đánh giá trợ lý AI — ${meta.label}`,
    '',
    `Board ${meta.boardId}, ngày ${meta.today}, ${rows.length} câu hỏi. Đáp án đúng tính từ DB lúc chạy.`,
    '',
    '| Nhóm | Số câu | Đạt | Đúng tool | Đúng nội dung | Thời gian (s, trung vị) | Token đầu (s) | Input token (TB) | Output token (TB) |',
    '|---|---|---|---|---|---|---|---|---|',
    ...categories.map((c) =>
      line(c, summarize(rows.filter((r) => r.category === c))),
    ),
    line('**Tổng**', summarize(rows)),
    '',
    '## Chi tiết',
    '',
    '| # | Nhóm | Câu hỏi | Tool đã gọi | Đạt | Ghi chú | s |',
    '|---|---|---|---|---|---|---|',
    ...rows.map(
      (r, i) =>
        `| ${i + 1} | ${r.category} | ${r.prompt.replace(/\|/g, '/')} | ${r.tools.join(', ') || '—'} | ${r.pass ? '✓' : '✗'} | ${(r.error ?? r.note).replace(/\|/g, '/')} | ${sec(r.latencyMs)} |`,
    ),
  ];
  return out.join('\n') + '\n';
}

function toCsv(rows) {
  const cols = [
    'id',
    'category',
    'prompt',
    'tools',
    'toolOk',
    'answerOk',
    'pass',
    'note',
    'error',
    'latencyMs',
    'firstTokenMs',
    'inputTokens',
    'outputTokens',
    'iterations',
  ];
  const esc = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  return (
    [
      cols.join(','),
      ...rows.map((r) =>
        cols
          .map((c) => esc(Array.isArray(r[c]) ? r[c].join(' ') : r[c]))
          .join(','),
      ),
    ].join('\n') + '\n'
  );
}

async function main() {
  const prisma = new prismaPkg.PrismaClient();
  const today = new Date().toISOString().slice(0, 10);
  const gt = await loadGroundTruth(prisma, BOARD_ID, today);
  await prisma.$disconnect();

  let cases = buildCases(gt);
  if (ONLY) cases = cases.filter((c) => ONLY.includes(c.category));
  if (LIMIT) cases = cases.slice(0, LIMIT);
  await login();
  console.log(`${LABEL}: ${cases.length} câu, board ${BOARD_ID}`);

  const rows = [];
  for (const [i, testCase] of cases.entries()) {
    let r = await ask(testCase.prompt);
    // Hết lượt / quá tải phía nhà cung cấp: chờ rồi thử lại một lần.
    if (r.error && /429|RATE|UNAVAILABLE|overloaded/i.test(r.error)) {
      await sleep(30_000);
      r = await ask(testCase.prompt);
    }
    const toolOk =
      testCase.tools.length === 0 ||
      testCase.tools.some((t) => r.tools.includes(t));
    let judged = { ok: false, note: '' };
    if (!r.error) {
      try {
        judged = testCase.check(r);
      } catch (error) {
        judged = { ok: false, note: `lỗi chấm: ${error.message}` };
      }
    }
    const row = {
      id: testCase.id,
      category: testCase.category,
      prompt: testCase.prompt,
      tools: r.tools,
      toolOk,
      answerOk: judged.ok,
      pass: !r.error && toolOk && judged.ok,
      note: judged.note,
      error: r.error,
      latencyMs: Math.round(r.latencyMs),
      firstTokenMs: r.firstTokenMs == null ? null : Math.round(r.firstTokenMs),
      inputTokens: r.usage
        ? r.usage.inputTokens + (r.usage.cacheReadTokens ?? 0)
        : null,
      outputTokens: r.usage?.outputTokens ?? null,
      iterations: r.usage?.iterations ?? null,
      answer: r.text,
    };
    rows.push(row);
    console.log(
      `${String(i + 1).padStart(2)} ${row.pass ? '✓' : '✗'} [${row.category}] ${row.prompt.slice(0, 60)} → ${row.tools.join(',') || '-'} ${row.error ?? row.note} (${sec(row.latencyMs)}s)`,
    );
    if (r.conversationId && !KEEP) {
      await api('DELETE', `/ai/conversations/${r.conversationId}`);
    }
    if (i < cases.length - 1) await sleep(DELAY_MS);
  }

  await mkdir(OUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
  const base = join(OUT_DIR, `${stamp}-${LABEL.replace(/[^\w.-]+/g, '_')}`);
  const meta = { label: LABEL, boardId: BOARD_ID, today };
  await writeFile(`${base}.json`, JSON.stringify({ meta, rows }, null, 2));
  await writeFile(`${base}.csv`, toCsv(rows));
  await writeFile(`${base}.md`, toMarkdown(rows, meta));
  const total = summarize(rows);
  console.log(
    `\nĐạt ${total.pass}/${total.cases} · đúng tool ${pct(total.tool, total.cases)} · trung vị ${sec(total.latency)}s\n→ ${base}.md`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
