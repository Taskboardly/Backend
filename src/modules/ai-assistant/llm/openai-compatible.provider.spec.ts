import { ConfigService } from '@nestjs/config';
import { ConfigKey } from '@common/enums/config-key.enum';
import { AiStreamEvent } from '../ai-stream-event';
import { ToolInputError } from '../tools/tool-context';
import { LlmApiError } from './llm-api-error';
import { LlmTool } from './llm-provider.interface';
import {
  OpenAiCompatibleProvider,
  toProviderSchema,
} from './openai-compatible.provider';

const CONFIG: Record<string, unknown> = {
  [ConfigKey.AI_API_KEY]: 'test-key',
  [ConfigKey.AI_BASE_URL]: 'https://llm.test/v1/',
  [ConfigKey.AI_MODEL]: 'gemini-test',
  [ConfigKey.AI_MAX_OUTPUT_TOKENS]: 1000,
};

function makeConfig(overrides: Record<string, unknown> = {}): ConfigService {
  const values = { ...CONFIG, ...overrides };
  return {
    get: (key: string) => values[key],
    getOrThrow: (key: string) => {
      if (values[key] === undefined) throw new Error(`missing ${key}`);
      return values[key];
    },
  } as unknown as ConfigService;
}

/** Response SSE, cắt lẻ chunk giữa dòng để thử bộ đọc buffer. */
function sse(chunks: unknown[]): Response {
  const text =
    chunks.map((chunk) => `data: ${JSON.stringify(chunk)}\n\n`).join('') +
    'data: [DONE]\n\n';
  const bytes = new TextEncoder().encode(text);
  const mid = Math.floor(bytes.length / 2);
  return new Response(
    new ReadableStream({
      start(controller) {
        controller.enqueue(bytes.slice(0, mid));
        controller.enqueue(bytes.slice(mid));
        controller.close();
      },
    }),
    { status: 200 },
  );
}

function makeTool(run: LlmTool['run']): LlmTool {
  return {
    name: 'search_cards',
    description: 'Search',
    label: 'Đang tìm',
    inputSchema: {
      type: 'object',
      properties: { q: { type: 'string' } },
      additionalProperties: false,
    },
    run,
  };
}

describe('OpenAiCompatibleProvider', () => {
  const fetchMock = jest.fn();
  const originalFetch = global.fetch;

  beforeEach(() => {
    fetchMock.mockReset();
    global.fetch = fetchMock as unknown as typeof fetch;
  });
  afterAll(() => {
    global.fetch = originalFetch;
  });

  it('needs key, base url and model to be configured', () => {
    expect(new OpenAiCompatibleProvider(makeConfig()).isConfigured()).toBe(
      true,
    );
    expect(
      new OpenAiCompatibleProvider(
        makeConfig({ [ConfigKey.AI_API_KEY]: undefined }),
      ).isConfigured(),
    ).toBe(false);
    expect(
      new OpenAiCompatibleProvider(
        makeConfig({ [ConfigKey.AI_MODEL]: '' }),
      ).isConfigured(),
    ).toBe(false);
  });

  it('streams text tokens and sums usage', async () => {
    fetchMock.mockResolvedValueOnce(
      sse([
        { choices: [{ delta: { content: 'Xin ' } }] },
        { choices: [{ delta: { content: 'chào' }, finish_reason: 'stop' }] },
        { choices: [], usage: { prompt_tokens: 10, completion_tokens: 3 } },
      ]),
    );
    const events: AiStreamEvent[] = [];

    const usage = await new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      emit: (event) => events.push(event),
    });

    expect(events).toEqual([
      { type: 'token', text: 'Xin ' },
      { type: 'token', text: 'chào' },
    ]);
    expect(usage).toMatchObject({
      inputTokens: 10,
      outputTokens: 3,
      iterations: 1,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://llm.test/v1/chat/completions');
    expect((init.headers as Record<string, string>).Authorization).toBe(
      'Bearer test-key',
    );
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe('gemini-test');
    expect(body.messages[0]).toEqual({ role: 'system', content: 'sys' });
    expect(body.tools).toBeUndefined();
  });

  it('asks the model to continue when the stream stops without finish_reason', async () => {
    fetchMock
      .mockResolvedValueOnce(
        sse([
          { choices: [{ delta: { content: 'Card **TBL-' } }] },
          { choices: [], usage: { prompt_tokens: 10, completion_tokens: 4 } },
        ]),
      )
      .mockResolvedValueOnce(
        sse([
          {
            choices: [
              { delta: { content: '1** đã xong.' }, finish_reason: 'stop' },
            ],
          },
          { choices: [], usage: { prompt_tokens: 20, completion_tokens: 5 } },
        ]),
      );
    const events: AiStreamEvent[] = [];

    const usage = await new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'TBL-1 xong chưa?' }],
      tools: [],
      emit: (event) => events.push(event),
    });

    expect(events).toEqual([
      { type: 'token', text: 'Card **TBL-' },
      { type: 'token', text: '1** đã xong.' },
    ]);
    expect(usage).toMatchObject({ outputTokens: 9, iterations: 2 });
    const body = JSON.parse(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
    );
    expect(body.messages.slice(-2)).toEqual([
      { role: 'assistant', content: 'Card **TBL-' },
      { role: 'user', content: expect.stringContaining('Continue') },
    ]);
  });

  it('gives up continuing after two attempts', async () => {
    for (let i = 0; i < 3; i++) {
      fetchMock.mockResolvedValueOnce(
        sse([{ choices: [{ delta: { content: `p${i} ` } }] }]),
      );
    }
    const usage = await new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'hi' }],
      tools: [],
      emit: () => undefined,
    });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(usage.iterations).toBe(3);
  });

  it('runs tool calls and sends results (with Gemini extra_content) back', async () => {
    const extra = { google: { thought_signature: 'sig' } };
    fetchMock
      .mockResolvedValueOnce(
        sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'call_1',
                      function: { name: 'search_cards', arguments: '{"q":' },
                      extra_content: extra,
                    },
                  ],
                },
              },
            ],
          },
          {
            choices: [
              {
                delta: {
                  tool_calls: [{ index: 0, function: { arguments: '"bug"}' } }],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(
        sse([
          { choices: [{ delta: { content: 'Xong' }, finish_reason: 'stop' }] },
        ]),
      );
    const run = jest
      .fn()
      .mockResolvedValue({ content: '[]', summary: '0 card' });
    const events: AiStreamEvent[] = [];

    const usage = await new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'tìm bug' }],
      tools: [makeTool(run)],
      emit: (event) => events.push(event),
    });

    expect(run).toHaveBeenCalledWith({ q: 'bug' });
    expect(usage.iterations).toBe(2);
    expect(events.map((event) => event.type)).toEqual([
      'tool_start',
      'tool_result',
      'token',
    ]);

    const first = JSON.parse(
      (fetchMock.mock.calls[0] as [string, RequestInit])[1].body as string,
    );
    expect(first.tools[0].function.parameters).toEqual({
      type: 'object',
      properties: { q: { type: 'string' } },
    });

    const second = JSON.parse(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
    );
    expect(second.messages.slice(-2)).toEqual([
      {
        role: 'assistant',
        content: null,
        tool_calls: [
          {
            id: 'call_1',
            type: 'function',
            function: { name: 'search_cards', arguments: '{"q":"bug"}' },
            extra_content: extra,
          },
        ],
      },
      { role: 'tool', tool_call_id: 'call_1', content: '[]' },
    ]);
  });

  it('returns tool input errors to the model instead of failing', async () => {
    fetchMock
      .mockResolvedValueOnce(
        sse([
          {
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: 'c1',
                      function: { name: 'search_cards', arguments: '{}' },
                    },
                  ],
                },
                finish_reason: 'tool_calls',
              },
            ],
          },
        ]),
      )
      .mockResolvedValueOnce(sse([{ choices: [{ finish_reason: 'stop' }] }]));
    const run = jest
      .fn()
      .mockRejectedValue(new ToolInputError('q is required'));

    await new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      tools: [makeTool(run)],
      emit: () => undefined,
    });

    const second = JSON.parse(
      (fetchMock.mock.calls[1] as [string, RequestInit])[1].body as string,
    );
    expect(second.messages.at(-1)).toEqual({
      role: 'tool',
      tool_call_id: 'c1',
      content: 'Error: q is required',
    });
  });

  it('throws LlmApiError with the provider message on auth failure', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response(
        JSON.stringify([
          { error: { code: 400, message: 'API key not valid' } },
        ]),
        { status: 401 },
      ),
    );

    const promise = new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      emit: () => undefined,
    });

    await expect(promise).rejects.toBeInstanceOf(LlmApiError);
    await expect(promise).rejects.toMatchObject({
      status: 401,
      message: 'API key not valid',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('retries a 503 before streaming', async () => {
    jest.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(new Response('overloaded', { status: 503 }))
      .mockResolvedValueOnce(
        sse([
          { choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] },
        ]),
      );

    const promise = new OpenAiCompatibleProvider(makeConfig()).chat({
      system: 'sys',
      messages: [{ role: 'user', content: 'x' }],
      tools: [],
      emit: () => undefined,
    });
    await jest.advanceTimersByTimeAsync(1000);
    await expect(promise).resolves.toMatchObject({ iterations: 1 });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    jest.useRealTimers();
  });
});

describe('toProviderSchema', () => {
  it('drops additionalProperties at every level', () => {
    expect(
      toProviderSchema({
        type: 'object',
        additionalProperties: false,
        properties: {
          changes: {
            type: 'object',
            additionalProperties: false,
            properties: { tags: { type: 'array', items: { type: 'string' } } },
          },
        },
      }),
    ).toEqual({
      type: 'object',
      properties: {
        changes: {
          type: 'object',
          properties: { tags: { type: 'array', items: { type: 'string' } } },
        },
      },
    });
  });
});
