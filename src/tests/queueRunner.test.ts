// @vitest-environment jsdom
// @vitest-environment-options { "url": "https://www.facebook.com/marketplace/inbox" }
import { describe, expect, it, vi } from 'vitest';
import { MarketplaceQueueRunner } from '../content/queueRunner';
import { DEFAULT_AUTOMATION_RULES } from '../shared/defaults';

describe('MarketplaceQueueRunner unread auto-open', () => {
  it('abre conversa não lida automaticamente e faz retry após ociosidade', async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <div role="main">
          <div role="navigation" aria-label="Conversas">
            <a href="/messages/t/333" id="disabled-thread" aria-label="Mensagem não lida">
              <span>Lucas · Monitor</span>
            </a>
            <a href="/messages/t/444" id="target-thread" aria-label="Mensagem não lida">
              <span>Carla · Mesa</span>
            </a>
          </div>
        </div>
      `;

      const disabledThread = document.getElementById('disabled-thread')!;
      const targetThread = document.getElementById('target-thread')!;
      const disabledClick = vi.fn();
      const targetEvents: string[] = [];
      disabledThread.addEventListener('click', disabledClick);
      targetThread.addEventListener('mousedown', () => targetEvents.push('mousedown'));
      targetThread.addEventListener('mouseup', () => targetEvents.push('mouseup'));
      targetThread.addEventListener('click', (e) => {
        e.preventDefault();
        targetEvents.push('click');
      });

      const runner = new MarketplaceQueueRunner({
        getConfig: () => ({
          rules: { ...DEFAULT_AUTOMATION_RULES, enabled: true, autoScanUnreadThreads: true },
          overrides: {},
          autoCaptureStyle: false,
          threadStates: {
            '333': {
              threadId: '333',
              autoReplyCount: 0,
              aiDisabled: true,
              lastUpdatedAt: Date.now(),
            },
          },
        }),
        onCandidateReady: vi.fn(),
      });

      runner.start();
      // Simula atividade recente do usuário; sem nenhuma nova mutação, deve retentar ao ficar ocioso
      window.dispatchEvent(new Event('pointerdown'));
      await vi.advanceTimersByTimeAsync(600);
      expect(targetEvents).toEqual([]);

      await vi.advanceTimersByTimeAsync(2600);
      runner.stop();

      expect(disabledClick).not.toHaveBeenCalled();
      expect(targetEvents).toEqual(['mousedown', 'mouseup', 'click']);
    } finally {
      vi.useRealTimers();
    }
  });
});
