import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDefaultState } from '../shared/defaults';
import {
  exportBackupJson,
  loadState,
  parseBackupJson,
  trimState,
  updateState,
} from '../shared/storage';

function createChromeStorageMock() {
  const store: Record<string, unknown> = {};
  return {
    store,
    chromeMock: {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: store[key] }),
          set: async (items: Record<string, unknown>) => {
            Object.assign(store, items);
          },
        },
        onChanged: {
          addListener: () => undefined,
          removeListener: () => undefined,
        },
      },
    },
  };
}

describe('storage (chrome.storage.local, backup e sanitização)', () => {
  const originalChrome = (globalThis as { chrome?: unknown }).chrome;

  beforeEach(() => {
    const { chromeMock } = createChromeStorageMock();
    (globalThis as { chrome?: unknown }).chrome = chromeMock;
  });

  afterEach(() => {
    (globalThis as { chrome?: unknown }).chrome = originalChrome;
  });

  it('carrega estado padrão e serializa chamadas concorrentes de updateState sem perder escritas', async () => {
    const initial = await loadState();
    expect(initial.uiTheme).toBe('light');
    expect(initial.products).toEqual([]);

    await Promise.all([
      updateState((draft) => {
        draft.uiTheme = 'dark';
      }),
      updateState((draft) => {
        draft.sellerProfile.sellerName = 'Arthur';
      }),
      updateState((draft) => {
        draft.watchdog.sentTodayCount += 1;
      }),
      updateState((draft) => {
        draft.watchdog.sentTodayCount += 1;
      }),
    ]);

    const finalState = await loadState();
    expect(finalState.uiTheme).toBe('dark');
    expect(finalState.sellerProfile.sellerName).toBe('Arthur');
    expect(finalState.watchdog.sentTodayCount).toBe(2);
  });

  it('omite segredos no backup quando includeSecrets=false e preserva quando true', () => {
    const state = createDefaultState();
    state.provider.openrouter.apiKey = 'sk-or-secret';
    state.provider.gemini.apiKey = 'AIzaSecret';
    state.discordWebhook.webhookUrl = 'https://discord.com/api/webhooks/123456789012345678/token';

    const safeJson = exportBackupJson(state, false);
    expect(safeJson).not.toContain('sk-or-secret');
    expect(safeJson).not.toContain('AIzaSecret');
    expect(safeJson).not.toContain('webhooks/123456789012345678');

    const fullJson = exportBackupJson(state, true);
    expect(fullJson).toContain('sk-or-secret');
    expect(fullJson).toContain('webhooks/123456789012345678');
  });

  it('sanitiza URLs inválidas e limites de regras ao importar backup JSON', () => {
    const current = createDefaultState();
    current.discordWebhook.webhookUrl = 'https://discord.com/api/webhooks/111111111111111111/good';

    const maliciousBackup = JSON.stringify({
      uiTheme: 'system',
      rules: {
        confidenceThreshold: 5,
        debounceSeconds: 0,
      },
      discordWebhook: {
        enabled: true,
        webhookUrl: 'http://evil.example.com/steal',
      },
      products: [
        {
          id: 'p1',
          title: 'Produto Teste',
          listingUrlOrId: 'javascript:alert(1)',
          matchKeywords: ['teste'],
          status: 'available',
          minPricePolicy: 'never_reveal_auto',
          description: 'desc',
          pickupOverride: '',
          deliveryOverride: '',
          faqs: [],
          updatedAt: Date.now(),
        },
        {
          id: 'p2',
          title: 'Produto Válido',
          listingUrlOrId: 'https://www.facebook.com/marketplace/item/123456789012/',
          matchKeywords: ['valido'],
          status: 'available',
          minPricePolicy: 'never_reveal_auto',
          description: 'desc',
          pickupOverride: '',
          deliveryOverride: '',
          faqs: [],
          updatedAt: Date.now(),
        },
      ],
    });

    const imported = parseBackupJson(maliciousBackup, current);
    expect(imported.uiTheme).toBe('system');
    expect(imported.rules.confidenceThreshold).toBe(0.99);
    expect(imported.rules.debounceSeconds).toBe(1);
    // Mantém a URL válida anterior em vez de sobrescrever com URL inválida
    expect(imported.discordWebhook.webhookUrl).toBe(
      'https://discord.com/api/webhooks/111111111111111111/good'
    );
    expect(imported.products[0].listingUrlOrId).toBe('');
    expect(imported.products[1].listingUrlOrId).toBe(
      'https://www.facebook.com/marketplace/item/123456789012/'
    );
  });

  it('poda threadStates acima de 500 preservando conversas desligadas ou com pausa ativa', () => {
    const state = createDefaultState();
    const now = Date.now();
    state.threadStates['disabled-old'] = {
      threadId: 'disabled-old',
      autoReplyCount: 0,
      aiDisabled: true,
      lastUpdatedAt: 1,
    };
    state.threadStates['paused-active'] = {
      threadId: 'paused-active',
      autoReplyCount: 0,
      humanPausedUntil: now + 60_000,
      lastUpdatedAt: 2,
    };
    for (let i = 0; i < 510; i++) {
      state.threadStates[`t-${i}`] = {
        threadId: `t-${i}`,
        autoReplyCount: 1,
        lastUpdatedAt: 1000 + i,
      };
    }

    const trimmed = trimState(state);
    expect(Object.keys(trimmed.threadStates).length).toBe(500);
    expect(trimmed.threadStates['disabled-old']?.aiDisabled).toBe(true);
    expect(trimmed.threadStates['paused-active']?.humanPausedUntil).toBeGreaterThan(now);
    expect(trimmed.threadStates['t-0']).toBeUndefined();
    expect(trimmed.threadStates['t-509']).toBeDefined();
  });

  it('preserva e sanitiza deliveryGps em merge, export e import de backup', () => {
    const state = createDefaultState();
    state.deliveryGps.enabled = true;
    state.deliveryGps.origin.publicLabel = 'Pinheiros, São Paulo - SP';
    state.deliveryGps.origin.coords = { lat: -23.5666, lng: -46.6908 };
    state.deliveryGps.placeRules = [
      {
        id: 'p1',
        kind: 'blocked',
        placeName: 'Osasco',
        aliases: [],
        policyType: 'no_delivery',
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
    ];

    const json = exportBackupJson(state, false);
    const parsed = JSON.parse(json);
    parsed.deliveryGps.urbanDetourFactor = 9; // deve sofrer clamp para 2
    parsed.deliveryGps.tiers = [
      {
        id: 't1',
        label: 'Teste',
        minKm: -5,
        maxKm: 2,
        policyType: 'split_ride',
        sellerSharePercent: 180,
        quoteBehavior: 'explain_rule',
        action: 'reply',
      },
    ];

    const imported = parseBackupJson(JSON.stringify(parsed), createDefaultState());
    expect(imported.deliveryGps.enabled).toBe(true);
    expect(imported.deliveryGps.origin.publicLabel).toBe('Pinheiros, São Paulo - SP');
    expect(imported.deliveryGps.urbanDetourFactor).toBe(2);
    expect(imported.deliveryGps.tiers[0].minKm).toBe(0);
    expect(imported.deliveryGps.tiers[0].sellerSharePercent).toBe(100);
    expect(imported.deliveryGps.placeRules[0].placeName).toBe('Osasco');
  });
});
