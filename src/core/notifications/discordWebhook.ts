import type { ReviewQueueItem } from '../../shared/types';

const DISCORD_WEBHOOK_HOSTS = new Set([
  'discord.com',
  'www.discord.com',
  'discordapp.com',
  'www.discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

const REQUEST_TIMEOUT_MS = 10_000;

export interface DiscordWebhookPayload {
  username?: string;
  content?: string;
  allowed_mentions?: {
    parse?: string[];
    users?: string[];
  };
  embeds?: Array<{
    title?: string;
    url?: string;
    description?: string;
    color?: number;
    fields?: Array<{
      name: string;
      value: string;
      inline?: boolean;
    }>;
    footer?: {
      text: string;
    };
    timestamp?: string;
  }>;
}

export function normalizeDiscordUserId(raw: string | undefined): string {
  if (!raw) return '';
  const digits = raw.replace(/[^\d]/g, '').trim();
  // Snowflakes do Discord têm normalmente entre 17 e 20 dígitos (aceitamos 15..22 por margem)
  if (!/^\d{15,22}$/.test(digits)) return '';
  return digits;
}

export function isValidDiscordWebhookUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== 'https:') return false;
    if (!DISCORD_WEBHOOK_HOSTS.has(u.hostname.toLowerCase())) return false;
    return /^\/api\/(?:v\d+\/)?webhooks\/\d+\/[^/\s]+/i.test(u.pathname);
  } catch {
    return false;
  }
}

export function getDiscordWebhookOriginPattern(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!DISCORD_WEBHOOK_HOSTS.has(host)) return null;
    // Mapeia www.discord.com -> discord.com e www.discordapp.com -> discordapp.com para bater com manifest
    const normalizedHost = host.startsWith('www.') ? host.slice(4) : host;
    return `https://${normalizedHost}/*`;
  } catch {
    return null;
  }
}

function clip(raw: string | undefined, maxLen: number): string {
  if (!raw) return '';
  const clean = raw.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function buildMentionPrefix(mentionUserId: string | undefined): {
  mentionPrefix: string;
  allowedUsers: string[];
} {
  const userId = normalizeDiscordUserId(mentionUserId);
  if (!userId) {
    return { mentionPrefix: '', allowedUsers: [] };
  }
  return {
    mentionPrefix: `<@${userId}> `,
    allowedUsers: [userId],
  };
}

export function buildDiscordReviewPayload(
  item: ReviewQueueItem,
  mentionUserId?: string,
  now = Date.now()
): DiscordWebhookPayload {
  const { mentionPrefix, allowedUsers } = buildMentionPrefix(mentionUserId);
  const isUrgent =
    item.guardCode === 'EXTERNAL_LINK_OR_RISK' || item.guardCode === 'DOM_SEND_FALLBACK';
  const color = isUrgent ? 0xef4444 : 0xf59e0b;
  const validThreadUrl =
    item.threadUrl && /^https:\/\//i.test(item.threadUrl) ? item.threadUrl : undefined;

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    {
      name: 'Comprador',
      value: clip(item.buyerName || 'Cliente', 120),
      inline: true,
    },
    {
      name: 'Confiança / Intenção',
      value: `${Math.round(item.confidence * 100)}% · ${item.intent}`,
      inline: true,
    },
  ];

  if (item.listingPriceText) {
    fields.push({
      name: 'Preço exibido',
      value: clip(item.listingPriceText, 60),
      inline: true,
    });
  }

  fields.push({
    name: 'Mensagem do comprador',
    value: `>>> ${clip(item.lastBuyerMessage || '(sem texto)', 850)}`,
  });

  const reasonParts = [clip(item.reason, 500)];
  if (item.missingInfo.length > 0) {
    reasonParts.push(`Falta: ${item.missingInfo.join(', ')}`);
  }
  if (item.guardCode) {
    reasonParts.push(`[${item.guardCode}]`);
  }
  fields.push({
    name: 'Motivo da intervenção',
    value: clip(reasonParts.join('\n'), 900),
  });

  if (item.suggestedReply.trim()) {
    fields.push({
      name: 'Rascunho sugerido pela IA',
      value: clip(item.suggestedReply, 850),
    });
  }

  if (validThreadUrl) {
    fields.push({
      name: 'Conversa',
      value: `[Abrir conversa no Facebook](${validThreadUrl})`,
    });
  }

  return {
    username: 'Marketplace AutoReply AI',
    content: `${mentionPrefix}🔔 **Intervenção necessária no Marketplace**`,
    allowed_mentions: {
      parse: [],
      users: allowedUsers,
    },
    embeds: [
      {
        title: clip(item.listingTitle || 'Anúncio Marketplace', 240),
        url: validThreadUrl,
        color,
        fields,
        footer: {
          text: 'Marketplace AutoReply AI · Abra o Painel Lateral para revisar e enviar',
        },
        timestamp: new Date(now).toISOString(),
      },
    ],
  };
}

export function buildDiscordTestPayload(
  mentionUserId?: string,
  now = Date.now()
): DiscordWebhookPayload {
  const { mentionPrefix, allowedUsers } = buildMentionPrefix(mentionUserId);
  return {
    username: 'Marketplace AutoReply AI',
    content: `${mentionPrefix}✅ **Teste de Webhook do Discord concluído!**`,
    allowed_mentions: {
      parse: [],
      users: allowedUsers,
    },
    embeds: [
      {
        title: 'Integração configurada com sucesso',
        description:
          allowedUsers.length > 0
            ? `Quando a IA precisar de sua intervenção, este canal será notificado mencionando <@${allowedUsers[0]}>.`
            : 'Quando a IA precisar de sua intervenção, este canal será notificado automaticamente.',
        color: 0x10b981,
        footer: {
          text: 'Marketplace AutoReply AI',
        },
        timestamp: new Date(now).toISOString(),
      },
    ],
  };
}

export function buildDiscordCriticalErrorPayload(
  title: string,
  message: string,
  mentionUserId?: string,
  now = Date.now()
): DiscordWebhookPayload {
  const { mentionPrefix, allowedUsers } = buildMentionPrefix(mentionUserId);
  return {
    username: 'Marketplace AutoReply AI',
    content: `${mentionPrefix}🚨 **Alerta crítico na automação**`,
    allowed_mentions: {
      parse: [],
      users: allowedUsers,
    },
    embeds: [
      {
        title: clip(title, 200),
        description: clip(message, 1500),
        color: 0xef4444,
        footer: {
          text: 'Marketplace AutoReply AI · Verifique as Configurações',
        },
        timestamp: new Date(now).toISOString(),
      },
    ],
  };
}

export async function sendDiscordWebhook(
  webhookUrl: string,
  payload: DiscordWebhookPayload,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  const cleanUrl = webhookUrl.trim();
  if (!isValidDiscordWebhookUrl(cleanUrl)) {
    throw new Error(
      'URL do Webhook do Discord inválida. Use uma URL no formato https://discord.com/api/webhooks/...'
    );
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetchImpl(cleanUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(
        `Discord Webhook retornou HTTP ${res.status}${errText ? `: ${errText.slice(0, 180)}` : ''}`
      );
    }
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error('Tempo limite (10s) excedido ao enviar notificação para o Discord.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
