import { describe, it, expect, vi } from 'vitest';
import {
  AiAssistantError,
  MAX_AI_TOOL_ROUNDS,
  runAssistantToolLoop,
  type AiQuotaInfo,
  type ToolLoopParams,
} from '../services/aiQuotaService';

describe('runAssistantToolLoop (1 soru = 1 hak, max 3 tool turu)', () => {
  const sampleTools = [{ type: 'function', function: { name: 'getFinancialSummary' } }];

  it('consumes 1 quota credit on a direct answer without tools', async () => {
    const quotaUpdates: AiQuotaInfo[] = [];
    const invokeFn = vi.fn<ToolLoopParams['invokeFn']>(async () => ({
      message: { role: 'assistant', content: 'Sürünüzde 42 hayvan var.' },
      quota: { used: 1, limit: 20, remaining: 19 },
    }));
    const executeToolCall = vi.fn<ToolLoopParams['executeToolCall']>();

    const result = await runAssistantToolLoop({
      initialMessages: [{ role: 'user', content: 'Kaç hayvanım var?' }],
      tools: sampleTools,
      invokeFn,
      executeToolCall,
      onQuotaUpdate: (q) => quotaUpdates.push(q),
    });

    expect(invokeFn).toHaveBeenCalledTimes(1);
    expect(invokeFn.mock.calls[0]?.[0].turnId).toBeUndefined();
    expect(executeToolCall).not.toHaveBeenCalled();
    expect(result.toolRoundsExecuted).toBe(0);
    expect(result.finalMessage.content).toBe('Sürünüzde 42 hayvan var.');
    expect(quotaUpdates).toEqual([{ used: 1, limit: 20, remaining: 19 }]);
  });

  it('handles 1 tool round using the server turnId without consuming extra quota', async () => {
    const quotaUpdates: AiQuotaInfo[] = [];
    const invokeFn = vi
      .fn<ToolLoopParams['invokeFn']>()
      .mockResolvedValueOnce({
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'getFinancialSummary', arguments: '{}' } }],
        },
        turnId: 'turn-abc',
        toolRound: 1,
        maxToolRounds: 3,
        quota: { used: 2, limit: 20, remaining: 18 },
      })
      .mockResolvedValueOnce({
        message: { role: 'assistant', content: 'Bu ay net kârınız 45.000 TL.' },
        quota: { used: 2, limit: 20, remaining: 18 },
      });

    const executeToolCall = vi.fn<ToolLoopParams['executeToolCall']>(
      async () => 'Toplam Gelir: 100.000 TL, Gider: 55.000 TL'
    );

    const result = await runAssistantToolLoop({
      initialMessages: [{ role: 'user', content: 'Bu ayki gelir giderim ne?' }],
      tools: sampleTools,
      invokeFn,
      executeToolCall,
      onQuotaUpdate: (q) => quotaUpdates.push(q),
    });

    expect(invokeFn).toHaveBeenCalledTimes(2);
    expect(invokeFn.mock.calls[0]?.[0].turnId).toBeUndefined();
    expect(invokeFn.mock.calls[1]?.[0].turnId).toBe('turn-abc');
    expect(invokeFn.mock.calls[1]?.[0].tools).toEqual(sampleTools); // 1 < 3 olduğu için zincirlemeye açık
    expect(executeToolCall).toHaveBeenCalledTimes(1);
    expect(result.toolRoundsExecuted).toBe(1);
    expect(result.finalMessage.content).toBe('Bu ay net kârınız 45.000 TL.');
    expect(quotaUpdates[quotaUpdates.length - 1]).toEqual({ used: 2, limit: 20, remaining: 18 });
  });

  it('supports up to 3 chained tool rounds under a single turnId and omits tools after round 3', async () => {
    expect(MAX_AI_TOOL_ROUNDS).toBe(3);

    const invokeFn = vi
      .fn<ToolLoopParams['invokeFn']>()
      .mockResolvedValueOnce({
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call_r1', type: 'function', function: { name: 'tool1', arguments: '{}' } }],
        },
        turnId: 'turn-chain',
        toolRound: 1,
        maxToolRounds: 3,
        quota: { used: 3, limit: 20, remaining: 17 },
      })
      .mockResolvedValueOnce({
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call_r2', type: 'function', function: { name: 'tool2', arguments: '{}' } }],
        },
        turnId: 'turn-chain',
        toolRound: 2,
        maxToolRounds: 3,
        quota: { used: 3, limit: 20, remaining: 17 },
      })
      .mockResolvedValueOnce({
        message: {
          role: 'assistant',
          content: null,
          tool_calls: [{ id: 'call_r3', type: 'function', function: { name: 'tool3', arguments: '{}' } }],
        },
        turnId: 'turn-chain',
        toolRound: 3,
        maxToolRounds: 3,
        quota: { used: 3, limit: 20, remaining: 17 },
      })
      .mockResolvedValueOnce({
        message: { role: 'assistant', content: '3 aşamalı analiz tamamlandı.' },
        quota: { used: 3, limit: 20, remaining: 17 },
      });

    const executeToolCall = vi.fn<ToolLoopParams['executeToolCall']>(async (tc) => `Sonuç: ${tc.id}`);

    const result = await runAssistantToolLoop({
      initialMessages: [{ role: 'user', content: '3 adımlı karmaşık analiz yap' }],
      tools: sampleTools,
      invokeFn,
      executeToolCall,
    });

    expect(invokeFn).toHaveBeenCalledTimes(4); // İlk istek + 3 tool devam isteği
    expect(executeToolCall).toHaveBeenCalledTimes(3);
    expect(result.toolRoundsExecuted).toBe(3);

    // 1. çağrı (yeni soru): turnId yok, tools var
    expect(invokeFn.mock.calls[0]?.[0].turnId).toBeUndefined();
    expect(invokeFn.mock.calls[0]?.[0].tools).toEqual(sampleTools);
    // 2. çağrı (1. tool sonucu): turnId var, tools var
    expect(invokeFn.mock.calls[1]?.[0].turnId).toBe('turn-chain');
    expect(invokeFn.mock.calls[1]?.[0].tools).toEqual(sampleTools);
    // 3. çağrı (2. tool sonucu): turnId var, tools var
    expect(invokeFn.mock.calls[2]?.[0].turnId).toBe('turn-chain');
    expect(invokeFn.mock.calls[2]?.[0].tools).toEqual(sampleTools);
    // 4. çağrı (3. tool sonucu): turnId var, tools YOK (final cevap zorlanır)
    expect(invokeFn.mock.calls[3]?.[0].turnId).toBe('turn-chain');
    expect(invokeFn.mock.calls[3]?.[0].tools).toBeUndefined();

    expect(result.finalMessage.content).toBe('3 aşamalı analiz tamamlandı.');
    expect(result.quota).toEqual({ used: 3, limit: 20, remaining: 17 });
  });

  it('propagates DAILY_QUOTA_EXCEEDED error cleanly', async () => {
    const invokeFn = vi.fn<ToolLoopParams['invokeFn']>(async () => {
      throw new AiAssistantError(
        'Günlük 20 soru hakkınız doldu.',
        'DAILY_QUOTA_EXCEEDED',
        429,
        { used: 20, limit: 20, remaining: 0 }
      );
    });

    await expect(
      runAssistantToolLoop({
        initialMessages: [{ role: 'user', content: '21. soru' }],
        tools: sampleTools,
        invokeFn,
        executeToolCall: vi.fn<ToolLoopParams['executeToolCall']>(),
      })
    ).rejects.toMatchObject({
      code: 'DAILY_QUOTA_EXCEEDED',
      status: 429,
      quota: { used: 20, limit: 20, remaining: 0 },
    });
  });
});
