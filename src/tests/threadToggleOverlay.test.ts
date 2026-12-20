// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThreadToggleOverlay } from '../content/threadToggleOverlay';

function mockRect(width: number, height: number, left = 0, top = 0): DOMRect {
  return {
    x: left,
    y: top,
    width,
    height,
    left,
    top,
    right: left + width,
    bottom: top + height,
    toJSON: () => ({}),
  } as DOMRect;
}

describe('ThreadToggleOverlay', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('monta inline na barra nativa com "View buyer" e "More options" no popup do Marketplace', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <span>Marketplace</span>
        </div>
        <div id="action-row" style="display: flex; flex-direction: row; gap: 8px; width: 300px; height: 36px;">
          <div style="flex: 1;">
            <div role="button" id="btn-buyer" style="width: 140px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
              <span>View buyer</span>
            </div>
          </div>
          <div style="flex: 1;">
            <div role="button" id="btn-more" style="width: 140px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
              <span>More options</span>
            </div>
          </div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const pane = document.getElementById('chat-pane')!;
    const row = document.getElementById('action-row')!;
    const btnBuyer = document.getElementById('btn-buyer')!;
    const btnMore = document.getElementById('btn-more')!;
    const composer = document.getElementById('composer')!;

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(mockRect(300, 36, 814, 400));
    vi.spyOn(btnBuyer, 'getBoundingClientRect').mockReturnValue(mockRect(140, 36, 814, 400));
    vi.spyOn(btnMore, 'getBoundingClientRect').mockReturnValue(mockRect(140, 36, 962, 400));
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(mockRect(260, 32, 820, 670));
    for (const child of Array.from(row.children)) {
      vi.spyOn(child, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    }

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });

    overlay.start();

    const toggleInRow = row.querySelector('[data-fb-autoreply-thread-toggle="1"]');
    const fallbackRoot = document.querySelector('[data-fb-autoreply-thread-toggles="1"]');
    expect(toggleInRow).not.toBeNull();
    expect(toggleInRow?.getAttribute('data-fb-autoreply-toggle-mode')).toBe('inline');
    expect(fallbackRoot).toBeNull();

    overlay.stop();
  });

  it('monta inline quando "View buyer" é um link <a> e "More options" é [role="button"]', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <span>Marketplace</span>
        </div>
        <div id="action-row" style="display: flex; flex-direction: row; gap: 8px; width: 300px; height: 36px;">
          <div style="flex: 1;">
            <a href="/marketplace/profile/999/" id="btn-buyer" style="width: 140px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
              <span>View buyer</span>
            </a>
          </div>
          <div style="flex: 1;">
            <div role="button" id="btn-more" style="width: 140px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
              <span>More options</span>
            </div>
          </div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const pane = document.getElementById('chat-pane')!;
    const row = document.getElementById('action-row')!;
    const btnBuyer = document.getElementById('btn-buyer')!;
    const btnMore = document.getElementById('btn-more')!;
    const composer = document.getElementById('composer')!;

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(mockRect(300, 36, 814, 400));
    vi.spyOn(btnBuyer, 'getBoundingClientRect').mockReturnValue(mockRect(140, 36, 814, 400));
    vi.spyOn(btnMore, 'getBoundingClientRect').mockReturnValue(mockRect(140, 36, 962, 400));
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(mockRect(260, 32, 820, 670));
    for (const child of Array.from(row.children)) {
      vi.spyOn(child, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    }

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });

    overlay.start();

    expect(row.querySelector('[data-fb-autoreply-thread-toggle="1"]')).not.toBeNull();
    expect(document.querySelector('[data-fb-autoreply-thread-toggles="1"]')).toBeNull();

    overlay.stop();
  });

  it('monta inline em barra CSS grid de 2 colunas e restaura ao parar', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <span>Marketplace</span>
        </div>
        <div id="action-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; width: 300px; height: 36px;">
          <a href="/marketplace/profile/999/" id="btn-buyer" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
            <span>View buyer</span>
          </a>
          <div role="button" id="btn-more" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
            <span>More options</span>
          </div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const pane = document.getElementById('chat-pane')!;
    const row = document.getElementById('action-row')!;
    const btnBuyer = document.getElementById('btn-buyer')!;
    const btnMore = document.getElementById('btn-more')!;
    const composer = document.getElementById('composer')!;

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(mockRect(300, 36, 814, 400));
    vi.spyOn(btnBuyer, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    vi.spyOn(btnMore, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 968, 400));
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(mockRect(260, 32, 820, 670));

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });

    overlay.start();

    expect(row.querySelector('[data-fb-autoreply-thread-toggle="1"]')).not.toBeNull();
    expect(row.style.gridTemplateColumns).toBe('repeat(2, minmax(0px, 1fr)) auto');

    overlay.stop();
    expect(row.style.gridTemplateColumns).toBe('1fr 1fr');
  });

  it('aplica e limpa outline de foco ao disparar evento focus/blur com :focus-visible', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <span>Marketplace</span>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;
    const pane = document.getElementById('chat-pane')!;
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });
    overlay.start();

    const btn = document.querySelector<HTMLButtonElement>('[data-fb-autoreply-thread-toggle="1"] button')!;
    vi.spyOn(btn, 'matches').mockImplementation((sel) => sel === ':focus-visible');

    btn.dispatchEvent(new FocusEvent('focus'));
    expect(btn.style.outline).toContain('solid');

    btn.dispatchEvent(new FocusEvent('blur'));
    expect(btn.style.outline).not.toContain('solid');

    overlay.stop();
  });

  it('não exibe toggle de IA em conversas no modo compra (View seller / Ver vendedor)', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px;">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <div role="button">Ver vendedor</div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Escrever para Jeff · Jogo de Panelas"></div>
      </div>
    `;
    const pane = document.getElementById('chat-pane')!;
    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });
    overlay.start();

    expect(document.querySelector('[data-fb-autoreply-thread-toggle="1"]')).toBeNull();
    overlay.stop();
  });

  it('evita flicker: muda para floating e bloqueia inline se o botão fizer a barra crescer de altura', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$220 - Jogo de Panelas</a>
          <span>Marketplace</span>
        </div>
        <div id="action-row" style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; width: 300px; height: 36px;">
          <a href="/marketplace/profile/999/" id="btn-buyer" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
            <span>View buyer</span>
          </a>
          <div role="button" id="btn-more" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 6px;">
            <span>More options</span>
          </div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const pane = document.getElementById('chat-pane')!;
    const row = document.getElementById('action-row')!;
    const btnBuyer = document.getElementById('btn-buyer')!;
    const btnMore = document.getElementById('btn-more')!;
    const composer = document.getElementById('composer')!;

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));
    vi.spyOn(row, 'getBoundingClientRect').mockImplementation(() => {
      const hasToggle = Boolean(row.querySelector('[data-fb-autoreply-thread-toggle="1"]'));
      return mockRect(300, hasToggle ? 72 : 36, 814, 400);
    });
    vi.spyOn(btnBuyer, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    vi.spyOn(btnMore, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 968, 400));
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(mockRect(260, 32, 820, 670));

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });

    overlay.start();

    expect(row.querySelector('[data-fb-autoreply-thread-toggle="1"]')).toBeNull();
    expect(row.style.gridTemplateColumns).toBe('1fr 1fr');
    const floatingToggle = document.querySelector(
      '[data-fb-autoreply-thread-toggles="1"] [data-fb-autoreply-thread-toggle="1"]'
    );
    expect(floatingToggle).not.toBeNull();
    expect(floatingToggle?.getAttribute('data-fb-autoreply-toggle-mode')).toBe('floating');

    // refresh() subsequente não tenta voltar para inline
    (overlay as unknown as { syncNow: () => void }).syncNow();
    expect(row.querySelector('[data-fb-autoreply-thread-toggle="1"]')).toBeNull();
    expect(
      document.querySelector(
        '[data-fb-autoreply-thread-toggles="1"] [data-fb-autoreply-thread-toggle="1"]'
      )
    ).not.toBeNull();

    overlay.stop();
  });

  it('força flex-wrap: nowrap e min-width: 0 nos irmãos para manter o botão IA na mesma linha e restaura ao parar', () => {
    document.body.innerHTML = `
      <div role="dialog" id="chat-pane" style="width: 328px; height: 420px; background-color: rgb(36, 37, 38);">
        <div id="header">
          <a href="/marketplace/item/123456789012/">R$50 - Lightbar LED</a>
          <span>Marketplace</span>
        </div>
        <div id="action-row" style="display: flex; flex-direction: row; flex-wrap: wrap; gap: 8px; width: 300px; height: 36px;">
          <div id="slot-1" style="flex: 1 0 48%;">
            <div role="button" id="btn-pending" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 8px;">
              <span>Mark as pending</span>
            </div>
          </div>
          <div id="slot-2" style="flex: 1 0 48%;">
            <div role="button" id="btn-more" style="width: 146px; height: 36px; background-color: rgb(58, 59, 60); color: rgb(228, 230, 235); border-radius: 8px;">
              <span>More options</span>
            </div>
          </div>
        </div>
        <div id="composer" contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const pane = document.getElementById('chat-pane')!;
    const row = document.getElementById('action-row')!;
    const slot1 = document.getElementById('slot-1')!;
    const slot2 = document.getElementById('slot-2')!;
    const btnPending = document.getElementById('btn-pending')!;
    const btnMore = document.getElementById('btn-more')!;
    const composer = document.getElementById('composer')!;

    vi.spyOn(pane, 'getBoundingClientRect').mockReturnValue(mockRect(328, 420, 800, 300));
    vi.spyOn(row, 'getBoundingClientRect').mockReturnValue(mockRect(300, 36, 814, 400));
    vi.spyOn(slot1, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    vi.spyOn(slot2, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 968, 400));
    vi.spyOn(btnPending, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 814, 400));
    vi.spyOn(btnMore, 'getBoundingClientRect').mockReturnValue(mockRect(146, 36, 968, 400));
    vi.spyOn(composer, 'getBoundingClientRect').mockReturnValue(mockRect(260, 32, 820, 670));

    const overlay = new ThreadToggleOverlay({
      getOverrides: () => ({}),
      getThreadStates: () => ({}),
      isGlobalEnabled: () => true,
      onToggleThread: () => {},
      isContextValid: () => true,
    });

    overlay.start();

    expect(row.querySelector('[data-fb-autoreply-thread-toggle="1"]')).not.toBeNull();
    expect(row.style.getPropertyValue('flex-wrap')).toBe('nowrap');
    expect(slot1.style.getPropertyValue('min-width')).toBe('0px');
    expect(slot2.style.getPropertyValue('min-width')).toBe('0px');
    expect(slot1.style.getPropertyValue('flex-basis')).toBe('0px');
    expect(slot2.style.getPropertyValue('flex-basis')).toBe('0px');

    overlay.stop();
    expect(row.style.getPropertyValue('flex-wrap')).toBe('wrap');
    expect(slot1.style.getPropertyValue('flex-basis')).toBe('48%');
  });
});
