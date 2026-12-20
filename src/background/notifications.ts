import {
  buildDiscordCriticalErrorPayload,
  buildDiscordReviewPayload,
  sendDiscordWebhook,
} from '../core/notifications/discordWebhook';
import { appendLog, updateState } from '../shared/storage';
import type { DiscordWebhookConfig, ReviewQueueItem } from '../shared/types';

export function notifyReviewNeeded(item: ReviewQueueItem): void {
  if (!chrome.notifications?.create) return;
  const title = `Revisão necessária: ${item.listingTitle.slice(0, 42)}`;
  const message = `${item.buyerName}: "${item.lastBuyerMessage.slice(0, 80)}"\nMotivo: ${item.reason.slice(0, 100)}`;

  chrome.notifications.create(`review:${item.id}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title,
    message,
    priority: 1,
  });
}

const CRITICAL_NOTIFY_COOLDOWN_MS = 5 * 60_000;
const lastCriticalNotifyByKey = new Map<string, number>();

export function notifyCriticalError(title: string, message: string, category = 'critical'): void {
  if (!chrome.notifications?.create) return;
  const now = Date.now();
  const prev = lastCriticalNotifyByKey.get(category) ?? 0;
  if (now - prev < CRITICAL_NOTIFY_COOLDOWN_MS) return;
  lastCriticalNotifyByKey.set(category, now);

  chrome.notifications.create(`error:${category}`, {
    type: 'basic',
    iconUrl: chrome.runtime.getURL('icons/icon-128.png'),
    title,
    message: message.slice(0, 220),
    priority: 2,
  });
}

export async function notifyDiscordReviewNeeded(
  config: DiscordWebhookConfig,
  item: ReviewQueueItem
): Promise<void> {
  if (!config.enabled || !config.webhookUrl.trim()) return;
  if (item.guardCode === 'DRAFT_MODE' && !config.notifyInDraftMode) return;

  try {
    const payload = buildDiscordReviewPayload(item, config.mentionUserId);
    await sendDiscordWebhook(config.webhookUrl, payload);
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Erro ao enviar Webhook do Discord.';
    await updateState((draft) => {
      appendLog(draft, {
        level: 'warning',
        type: 'error',
        threadId: item.threadId,
        buyerName: item.buyerName,
        listingTitle: item.listingTitle,
        summary: 'Falha ao enviar notificação para o Discord',
        detail: errMsg,
      });
    }).catch(() => undefined);
  }
}

export async function notifyDiscordCriticalError(
  config: DiscordWebhookConfig,
  title: string,
  message: string
): Promise<void> {
  if (!config.enabled || !config.notifyOnCriticalErrors || !config.webhookUrl.trim()) return;

  try {
    const payload = buildDiscordCriticalErrorPayload(title, message, config.mentionUserId);
    await sendDiscordWebhook(config.webhookUrl, payload);
  } catch {
    // Evita loop de logs em erro crítico
  }
}
