import { describe, expect, it, vi } from 'vitest';
import {
  buildDiscordReviewPayload,
  buildDiscordTestPayload,
  isValidDiscordWebhookUrl,
  normalizeDiscordUserId,
  sendDiscordWebhook,
} from '../core/notifications/discordWebhook';
import type { ReviewQueueItem } from '../shared/types';

function makeReviewItem(overrides: Partial<ReviewQueueItem> = {}): ReviewQueueItem {
  return {
    id: 'rev-1',
    threadId: '123456789',
    threadUrl: 'https://www.facebook.com/messages/t/123456789',
    buyerName: 'João Pedro',
    listingTitle: 'iPhone 13 128GB Azul',
    listingPriceText: 'R$ 2.300',
    lastBuyerMessage: 'Aceita R$ 1.800 hoje?',
    lastBuyerMessageHash: 'h1',
    suggestedReply: 'Consigo fechar no máximo em R$ 2.100 no Pix.',
    reason: 'Oferta abaixo do mínimo configurado (R$ 2.100).',
    intent: 'price_negotiation',
    confidence: 0.91,
    missingInfo: [],
    guardCode: 'BELOW_MIN_PRICE',
    createdAt: 1700000000000,
    status: 'pending',
    ...overrides,
  };
}

describe('discordWebhook', () => {
  it('normaliza ID de usuário do Discord e valida URLs de Webhook', () => {
    expect(normalizeDiscordUserId('123456789012345678')).toBe('123456789012345678');
    expect(normalizeDiscordUserId('<@123456789012345678>')).toBe('123456789012345678');
    expect(normalizeDiscordUserId('abc123')).toBe('');

    expect(
      isValidDiscordWebhookUrl('https://discord.com/api/webhooks/123456789012345678/abcDEF_123')
    ).toBe(true);
    expect(
      isValidDiscordWebhookUrl('https://discordapp.com/api/webhooks/123456789012345678/token')
    ).toBe(true);
    expect(isValidDiscordWebhookUrl('http://discord.com/api/webhooks/123/abc')).toBe(false);
    expect(isValidDiscordWebhookUrl('https://evil.example.com/api/webhooks/123/abc')).toBe(false);
  });

  it('monta payload de intervenção mencionando o vendedor quando userId é informado', () => {
    const item = makeReviewItem();
    const withMention = buildDiscordReviewPayload(item, '<@987654321098765432>');
    expect(withMention.content).toContain('<@987654321098765432>');
    expect(withMention.allowed_mentions).toEqual({
      parse: [],
      users: ['987654321098765432'],
    });
    expect(withMention.embeds?.[0].title).toBe('iPhone 13 128GB Azul');
    expect(withMention.embeds?.[0].color).toBe(0xf59e0b);
    const fieldValues = withMention.embeds?.[0].fields?.map((f) => f.value).join('\n') ?? '';
    expect(fieldValues).toContain('João Pedro');
    expect(fieldValues).toContain('Aceita R$ 1.800 hoje?');
    expect(fieldValues).toContain('BELOW_MIN_PRICE');
    expect(fieldValues).toContain('https://www.facebook.com/messages/t/123456789');

    const urgent = buildDiscordReviewPayload(
      makeReviewItem({ guardCode: 'DOM_SEND_FALLBACK' }),
      ''
    );
    expect(urgent.content).not.toContain('<@');
    expect(urgent.allowed_mentions?.users).toEqual([]);
    expect(urgent.embeds?.[0].color).toBe(0xef4444);
  });

  it('envia webhook com POST JSON e trata erros HTTP ou URL inválida', async () => {
    const webhookUrl = 'https://discord.com/api/webhooks/123456789012345678/secret-token';
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response('Unknown Webhook', { status: 404 }));

    const testPayload = buildDiscordTestPayload('123456789012345678');
    await sendDiscordWebhook(webhookUrl, testPayload, mockFetch as unknown as typeof fetch);

    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(mockFetch.mock.calls[0][0]).toBe(webhookUrl);
    expect(mockFetch.mock.calls[0][1]?.method).toBe('POST');

    await expect(
      sendDiscordWebhook(webhookUrl, testPayload, mockFetch as unknown as typeof fetch)
    ).rejects.toThrow(/HTTP 404/);

    await expect(sendDiscordWebhook('https://example.com/hook', testPayload)).rejects.toThrow(
      /inválida/i
    );
  });
});
