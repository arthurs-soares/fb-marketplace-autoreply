import { describe, expect, it } from 'vitest';
import {
  getDiscordWebhookOriginPattern,
  isFacebookMarketplaceTabUrl,
  isFacebookSellingTabUrl,
  sanitizeFacebookMarketplaceUrl,
  validateMessageSender,
} from '../background/messageSecurity';

const EXT_ID = 'abcdefghijklmnopabcdefghijklmnop';

describe('messageSecurity (validação de remetente e URLs)', () => {
  it('rejeita mensagens de extensões externas ou payload inválido', () => {
    expect(
      validateMessageSender(
        { type: 'OPENROUTER_START_OAUTH' },
        { id: 'other-extension-id' },
        EXT_ID
      ).allowed
    ).toBe(false);

    expect(
      validateMessageSender(null, { id: EXT_ID }, EXT_ID).allowed
    ).toBe(false);
  });

  it('permite ações privilegiadas apenas para páginas internas da extensão', () => {
    const okFromOptions = validateMessageSender(
      { type: 'OPENROUTER_START_OAUTH' },
      { id: EXT_ID, url: `chrome-extension://${EXT_ID}/options.html` },
      EXT_ID
    );
    expect(okFromOptions.allowed).toBe(true);

    const okFromOptionsTab = validateMessageSender(
      { type: 'OPEN_LISTING_PICKER' },
      {
        id: EXT_ID,
        url: `chrome-extension://${EXT_ID}/options.html`,
        tab: { id: 42, url: `chrome-extension://${EXT_ID}/options.html` } as chrome.tabs.Tab,
      },
      EXT_ID
    );
    expect(okFromOptionsTab.allowed).toBe(true);

    const blockedExternalFrameInOptionsTab = validateMessageSender(
      { type: 'OPEN_LISTING_PICKER' },
      {
        id: EXT_ID,
        url: 'https://evil.example.com/embed.html',
        tab: { id: 42, url: `chrome-extension://${EXT_ID}/options.html` } as chrome.tabs.Tab,
      },
      EXT_ID
    );
    expect(blockedExternalFrameInOptionsTab.allowed).toBe(false);

    const blockedFromTab = validateMessageSender(
      { type: 'OPENROUTER_START_OAUTH' },
      {
        id: EXT_ID,
        tab: { id: 10, url: 'https://www.facebook.com/marketplace/inbox' } as chrome.tabs.Tab,
      },
      EXT_ID
    );
    expect(blockedFromTab.allowed).toBe(false);

    const blockedWebhookFromTab = validateMessageSender(
      { type: 'TEST_DISCORD_WEBHOOK' },
      {
        id: EXT_ID,
        tab: { id: 10, url: 'https://www.facebook.com/messages/t/123' } as chrome.tabs.Tab,
      },
      EXT_ID
    );
    expect(blockedWebhookFromTab.allowed).toBe(false);
  });

  it('permite mensagens de content script apenas em abas do Facebook Marketplace/Messenger', () => {
    expect(
      validateMessageSender(
        { type: 'CONTENT_HEARTBEAT', payload: { url: 'https://www.facebook.com/marketplace/inbox', isMarketplace: true } },
        {
          id: EXT_ID,
          tab: { id: 1, url: 'https://www.facebook.com/marketplace/inbox' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(true);

    expect(
      validateMessageSender(
        { type: 'CONTENT_HEARTBEAT', payload: { url: 'https://evil.example.com', isMarketplace: true } },
        {
          id: EXT_ID,
          tab: { id: 1, url: 'https://evil.example.com/' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(false);

    expect(
      validateMessageSender(
        {
          type: 'SET_THREAD_AI_ENABLED',
          payload: { threadId: 't_1', enabled: false },
        },
        {
          id: EXT_ID,
          tab: { id: 1, url: 'https://www.facebook.com/marketplace/inbox' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(true);

    expect(
      validateMessageSender(
        {
          type: 'SET_THREAD_AI_ENABLED',
          payload: { threadId: 't_1', enabled: false },
        },
        {
          id: EXT_ID,
          tab: { id: 1, url: 'https://evil.example.com/' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(false);
  });

  it('restringe IMPORT_SELECTED_LISTINGS à aba Seus anúncios ou páginas internas', () => {
    expect(
      validateMessageSender(
        { type: 'IMPORT_SELECTED_LISTINGS', payload: { items: [], autoStudyWithAI: false } },
        {
          id: EXT_ID,
          tab: { id: 2, url: 'https://www.facebook.com/marketplace/you/selling' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(true);

    expect(
      validateMessageSender(
        { type: 'IMPORT_SELECTED_LISTINGS', payload: { items: [], autoStudyWithAI: false } },
        {
          id: EXT_ID,
          tab: { id: 2, url: 'https://www.facebook.com/marketplace/inbox' } as chrome.tabs.Tab,
        },
        EXT_ID
      ).allowed
    ).toBe(false);
  });

  it('sanitiza URLs do Facebook Marketplace contra protocolos inseguros ou hosts externos', () => {
    expect(isFacebookMarketplaceTabUrl('https://www.facebook.com/messages/t/999')).toBe(true);
    expect(isFacebookMarketplaceTabUrl('https://www.facebook.com/settings')).toBe(false);
    expect(isFacebookSellingTabUrl('https://www.facebook.com/marketplace/you/selling?ref=x')).toBe(true);

    expect(
      sanitizeFacebookMarketplaceUrl('https://www.facebook.com/messages/t/123456')
    ).toBe('https://www.facebook.com/messages/t/123456');

    expect(
      sanitizeFacebookMarketplaceUrl('javascript:alert(1)')
    ).toBe('https://www.facebook.com/marketplace/inbox');

    expect(
      sanitizeFacebookMarketplaceUrl('https://phishing.example.com/marketplace/inbox')
    ).toBe('https://www.facebook.com/marketplace/inbox');
  });

  it('normaliza padrões de origem opcional para Webhooks do Discord', () => {
    expect(getDiscordWebhookOriginPattern('https://discord.com/api/webhooks/1/a')).toBe('https://discord.com/*');
    expect(getDiscordWebhookOriginPattern('https://www.discord.com/api/webhooks/1/a')).toBe('https://discord.com/*');
    expect(getDiscordWebhookOriginPattern('https://canary.discord.com/api/webhooks/1/a')).toBe('https://canary.discord.com/*');
    expect(getDiscordWebhookOriginPattern('http://discord.com/api/webhooks/1/a')).toBeNull();
    expect(getDiscordWebhookOriginPattern('https://evil.com/api/webhooks/1/a')).toBeNull();
  });
});
