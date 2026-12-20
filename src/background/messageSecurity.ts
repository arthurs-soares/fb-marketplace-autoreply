import type { ExtensionMessage } from '../shared/messages';

const CONTENT_SCRIPT_MESSAGES = new Set<string>([
  'CONTENT_HEARTBEAT',
  'THREAD_CANDIDATE',
  'STYLE_OBSERVE_SNAPSHOT',
  'STYLE_SCAN_PROGRESS',
  'CONTENT_LOG',
  'SET_THREAD_AI_ENABLED',
]);

const LISTING_PICKER_MESSAGES = new Set<string>([
  'IMPORT_SELECTED_LISTINGS',
  'STOP_LISTINGS_SYNC',
]);

const DISCORD_ALLOWED_HOSTS = new Set([
  'discord.com',
  'www.discord.com',
  'discordapp.com',
  'www.discordapp.com',
  'ptb.discord.com',
  'canary.discord.com',
]);

export function isFacebookMarketplaceTabUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.facebook.com') {
      return false;
    }
    return (
      parsed.pathname.startsWith('/marketplace') ||
      parsed.pathname.startsWith('/messages')
    );
  } catch {
    return false;
  }
}

export function isFacebookSellingTabUrl(rawUrl?: string): boolean {
  if (!rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.facebook.com') {
      return false;
    }
    return parsed.pathname.startsWith('/marketplace/you/selling');
  } catch {
    return false;
  }
}

export function sanitizeFacebookMarketplaceUrl(
  rawUrl?: string,
  fallbackUrl = 'https://www.facebook.com/marketplace/inbox'
): string {
  if (!rawUrl || !rawUrl.trim()) return fallbackUrl;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:' || parsed.hostname !== 'www.facebook.com') {
      return fallbackUrl;
    }
    if (
      !parsed.pathname.startsWith('/marketplace') &&
      !parsed.pathname.startsWith('/messages')
    ) {
      return fallbackUrl;
    }
    return parsed.toString();
  } catch {
    return fallbackUrl;
  }
}

export function getDiscordWebhookOriginPattern(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (!DISCORD_ALLOWED_HOSTS.has(host)) return null;
    // Mapeia www.discord.com -> discord.com e www.discordapp.com -> discordapp.com para bater com manifest
    const normalizedHost = host.startsWith('www.') ? host.slice(4) : host;
    return `https://${normalizedHost}/*`;
  } catch {
    return null;
  }
}

export interface SenderValidationResult {
  allowed: boolean;
  reason?: string;
}

export function validateMessageSender(
  message: ExtensionMessage | unknown,
  sender: Pick<chrome.runtime.MessageSender, 'id' | 'tab' | 'url'>,
  ownExtensionId: string | undefined
): SenderValidationResult {
  if (!message || typeof message !== 'object' || typeof (message as { type?: unknown }).type !== 'string') {
    return { allowed: false, reason: 'Payload de mensagem inválido.' };
  }

  if (!ownExtensionId || sender.id !== ownExtensionId) {
    return { allowed: false, reason: 'Remetente externo não autorizado.' };
  }

  const msgType = (message as { type: string }).type;
  const extensionOriginPrefix = `chrome-extension://${ownExtensionId}/`;
  const isFromTab = Boolean(sender.tab);
  const senderUrl = sender.tab?.url ?? sender.url;
  const isExtensionDocument = sender.url
    ? sender.url.startsWith(extensionOriginPrefix)
    : Boolean(sender.tab?.url?.startsWith(extensionOriginPrefix));

  // Páginas internas da extensão (options.html em aba, sidepanel.html, popup.html)
  // recebem sender.tab preenchido quando abertas como aba do navegador.
  if (isExtensionDocument) {
    return { allowed: true };
  }

  if (!isFromTab) {
    if (sender.url && !sender.url.startsWith(extensionOriginPrefix)) {
      return { allowed: false, reason: 'Origem da extensão inválida.' };
    }
    return { allowed: true };
  }

  if (CONTENT_SCRIPT_MESSAGES.has(msgType)) {
    if (isFacebookMarketplaceTabUrl(senderUrl)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Mensagem ${msgType} permitida apenas em abas do Facebook Marketplace/Messenger.`,
    };
  }

  if (LISTING_PICKER_MESSAGES.has(msgType)) {
    if (isFacebookSellingTabUrl(senderUrl)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      reason: `Mensagem ${msgType} permitida apenas na página Seus anúncios do Marketplace.`,
    };
  }

  return {
    allowed: false,
    reason: `Ação privilegiada (${msgType}) não permitida a partir de abas externas.`,
  };
}
