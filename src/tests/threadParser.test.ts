// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { detectMarketplaceThread } from '../content/marketplaceGuard';
import { MarketplaceQueueRunner } from '../content/queueRunner';
import {
  findActiveChatPane,
  findAllChatPanes,
  findCloseChatButton,
  findThreadItems,
  findThreadListContainer,
} from '../content/selectors';
import { extractAllThreadSnapshots, extractThreadSnapshot } from '../content/threadParser';
import { DEFAULT_AUTOMATION_RULES } from '../shared/defaults';

describe('marketplaceGuard & threadParser (DOM)', () => {
  it('rejeita conversas pessoais do Messenger que não são do Marketplace', () => {
    document.body.innerHTML = `
      <div role="main">
        <h2>Maria Silva</h2>
        <div role="grid">
          <div role="row" data-author="buyer">
            <div dir="auto">Oi, vem almoçar domingo?</div>
          </div>
        </div>
      </div>
    `;

    const check = detectMarketplaceThread(document, 'https://www.facebook.com/messages/t/999888777');
    expect(check.isMarketplace).toBe(false);
  });

  it('reconhece conversa do Marketplace, separa comprador/vendedor e agrupa mensagens picadas', () => {
    document.body.innerHTML = `
      <div role="main">
        <h2>João Pedro · iPhone 13 128GB Azul</h2>
        <a href="https://www.facebook.com/marketplace/item/555666777888/">iPhone 13 128GB Azul R$ 2.300</a>
        <div role="grid">
          <div role="row" aria-label="Você enviou">
            <div dir="auto">Olá! Ainda está disponível sim.</div>
          </div>
          <div role="row" data-author="buyer">
            <div dir="auto">Show</div>
          </div>
          <div role="row" data-author="buyer">
            <div dir="auto">Qual bairro você fica?</div>
          </div>
        </div>
        <div contenteditable="true" role="textbox" aria-label="Mensagem"></div>
      </div>
    `;

    const snap = extractThreadSnapshot(
      document,
      'https://www.facebook.com/messages/t/1234567890'
    );

    expect(snap.isMarketplace).toBe(true);
    expect(snap.listingId).toBe('555666777888');
    expect(snap.buyerName).toBe('João Pedro');
    expect(snap.listingTitle).toBe('iPhone 13 128GB Azul');
    expect(snap.listingPriceText).toBe('R$ 2.300');
    expect(snap.messages).toHaveLength(3);
    expect(snap.messages[0].role).toBe('seller');
    expect(snap.lastMessageRole).toBe('buyer');
    expect(snap.lastBuyerMessageText).toBe('Show\nQual bairro você fica?');
    expect(snap.lastBuyerHasOnlyMedia).toBe(false);
  });

  it('detecta quando a última mensagem do comprador é somente áudio/mídia', () => {
    document.body.innerHTML = `
      <div role="main">
        <h2>Ana Costa · Mesa de Escritório</h2>
        <a href="/marketplace/item/1122334455/">Ver anúncio</a>
        <div role="grid">
          <div role="row" data-author="buyer">
            <div aria-label="Mensagem de voz de 0:12"></div>
          </div>
        </div>
      </div>
    `;

    const snap = extractThreadSnapshot(document, 'https://www.facebook.com/marketplace/inbox');
    expect(snap.isMarketplace).toBe(true);
    expect(snap.lastBuyerHasOnlyMedia).toBe(true);
    expect(snap.lastMessageRole).toBe('buyer');
  });

  it('isola painel direito do chat no Marketplace Inbox com sidebar Venda/Compra e extrai comprador/anúncio do composer', () => {
    document.body.innerHTML = `
      <div role="main">
        <div class="inbox-split">
          <div class="left-sidebar">
            <h1>Caixa de Entrada</h1>
            <div>Venda</div>
            <div>Compra</div>
            <div>Mais</div>
            <div role="button">Jeff · Kit Panelas Ditália Bianco 10 Peças Ant</div>
            <div role="button">Maria · Micro-ondas Brastemp</div>
          </div>
          <div class="right-chat-pane">
            <div class="messages-scroll">
              <div style="text-align: right">
                <div dir="auto">Olá! Ainda está disponível sim.</div>
              </div>
              <div style="text-align: left">
                <div dir="auto">Qual bairro fica para retirar?</div>
              </div>
            </div>
            <div class="composer-bar">
              <div
                contenteditable="true"
                role="textbox"
                aria-label="Escrever para Jeff · Kit Panelas Ditália Bianco 10 Peças Ant"
              ></div>
            </div>
          </div>
        </div>
      </div>
    `;

    const snap = extractThreadSnapshot(document, 'https://www.facebook.com/marketplace/inbox');
    expect(snap.isMarketplace).toBe(true);
    expect(snap.buyerName).toBe('Jeff');
    expect(snap.listingTitle).toBe('Kit Panelas Ditália Bianco 10 Peças Ant');
    expect(snap.messages).toHaveLength(2);
    expect(snap.messages[0]).toMatchObject({ role: 'seller', text: 'Olá! Ainda está disponível sim.' });
    expect(snap.messages[1]).toMatchObject({ role: 'buyer', text: 'Qual bairro fica para retirar?' });
    expect(snap.lastMessageRole).toBe('buyer');
    expect(snap.lastBuyerMessageText).toBe('Qual bairro fica para retirar?');
  });

  it('ignora Venda/Compra quando não há conversa aberta e ignora chips de resposta rápida do Facebook', () => {
    // 1. Sem composer aberto
    document.body.innerHTML = `
      <div role="main">
        <h1>Caixa de Entrada</h1>
        <div dir="auto">Venda</div>
        <div dir="auto">Compra</div>
      </div>
    `;
    const emptySnap = extractThreadSnapshot(document, 'https://www.facebook.com/marketplace/inbox');
    expect(emptySnap.messages).toHaveLength(0);
    expect(emptySnap.lastMessageRole).toBe('unknown');

    // 2. Com conversa aberta e chip de resposta rápida (botão azul à direita) abaixo da msg do comprador
    document.body.innerHTML = `
      <div role="main">
        <div class="inbox-split">
          <div class="left-sidebar">
            <h1>Caixa de Entrada</h1>
            <div>Venda</div>
            <div>Compra</div>
          </div>
          <div class="right-chat-pane">
            <div class="messages-scroll">
              <div style="text-align: left">
                <div dir="auto">Olá, ainda tem o fone disponível?</div>
              </div>
              <div role="button" style="text-align: right">
                <div dir="auto">Sim, ainda está disponível.</div>
              </div>
            </div>
            <div contenteditable="true" role="textbox" aria-label="Escrever para Jeff · Fone KZ EDX"></div>
          </div>
        </div>
      </div>
    `;
    const snapWithChip = extractThreadSnapshot(document, 'https://www.facebook.com/marketplace/inbox');
    expect(snapWithChip.messages).toHaveLength(1);
    expect(snapWithChip.lastMessageRole).toBe('buyer');
    expect(snapWithChip.lastBuyerMessageText).toBe('Olá, ainda tem o fone disponível?');
  });

  it('mantém lastBuyerMessageHash estável mesmo quando histórico antigo é carregado no DOM', () => {
    const renderDom = (extraOldMsgs: string) => {
      document.body.innerHTML = `
        <div role="main">
          <div class="right-chat-pane">
            <div class="messages-scroll">
              ${extraOldMsgs}
              <div style="text-align: right"><div dir="auto">Oi!</div></div>
              <div style="text-align: left"><div dir="auto">disponivel?</div></div>
            </div>
            <div contenteditable="true" role="textbox" aria-label="Escrever para Jeff · Fone KZ"></div>
          </div>
        </div>
      `;
      return extractThreadSnapshot(document, 'https://www.facebook.com/marketplace/inbox');
    };

    const snapBefore = renderDom('');
    const snapAfterLazyLoad = renderDom(
      '<div style="text-align: left"><div dir="auto">Msg antiga 1</div></div><div style="text-align: right"><div dir="auto">Msg antiga 2</div></div>'
    );

    expect(snapBefore.messages.length).toBe(2);
    expect(snapAfterLazyLoad.messages.length).toBe(4);
    expect(snapAfterLazyLoad.lastBuyerMessageHash).toBe(snapBefore.lastBuyerMessageHash);
  });

  it('encontra conversas na barra lateral mesmo com cabeçalho aninhado e sem conversa aberta', () => {
    document.body.innerHTML = `
      <div role="main">
        <div class="inbox-split">
          <div class="left-sidebar">
            <div class="sidebar-header">
              <h1>Caixa de Entrada</h1>
              <div role="tablist">
                <div role="tab">Venda</div>
                <div role="tab">Compra</div>
              </div>
            </div>
            <div class="thread-list">
              <div role="row">
                <div role="button">
                  <img src="avatar1.jpg" />
                  <span dir="auto">Carlos · Mouse Attack Shark X8</span>
                  <span dir="auto">Você: opa, tá disponível sim</span>
                </div>
              </div>
              <div role="row">
                <div role="button">
                  <img src="avatar2.jpg" />
                  <span dir="auto">Fernanda</span>
                  <span dir="auto">Teclado Mecânico Ajazz</span>
                </div>
              </div>
            </div>
          </div>
          <div class="empty-right-pane">Selecione uma conversa</div>
        </div>
      </div>
    `;

    const listContainer = findThreadListContainer(document);
    expect(listContainer?.className).toBe('left-sidebar');

    const items = findThreadItems(document);
    expect(items).toHaveLength(2);
    expect(items[0].textContent).toContain('Carlos');
    expect(items[1].textContent).toContain('Fernanda');
  });

  it('isola popup flutuante de bate-papo fora de role=main, encontra botão Fechar e mantém lista de conversas acessível', () => {
    document.body.innerHTML = `
      <div id="mount_0_0_root">
        <div role="banner">Facebook · Marketplace · Notificações</div>
        <div role="main">
          <div class="inbox-list">
            <h1>Caixa de Entrada</h1>
            <div>Venda</div>
            <div>Compra</div>
            <div role="button">Carlos · Mouse Attack Shark X8</div>
            <div role="button">Fernanda · Teclado Mecânico Ajazz</div>
            <div role="button">Pedro · Fone KZ EDX</div>
          </div>
        </div>
        <div class="chat-dock">
          <div class="chat-popup">
            <div class="chat-header">
              <h4>Carlos · Mouse Attack Shark X8</h4>
              <div role="button" aria-label="Fechar bate-papo">X</div>
            </div>
            <div role="grid">
              <div role="row" data-author="buyer"><div dir="auto">Ainda disponível?</div></div>
              <div role="row" aria-label="Você enviou"><div dir="auto">opa, tá disponível sim!</div></div>
            </div>
            <div contenteditable="true" role="textbox" aria-label="Mensagem"></div>
          </div>
        </div>
      </div>
    `;

    const chatPane = findActiveChatPane(document);
    expect(chatPane?.className).toBe('chat-popup');

    const closeBtn = findCloseChatButton(document, chatPane);
    expect(closeBtn?.getAttribute('aria-label')).toBe('Fechar bate-papo');

    // Lista de conversas em mainRoot continua 100% visível mesmo com o popup aberto!
    const items = findThreadItems(document);
    expect(items).toHaveLength(3);
  });

  it('lê múltiplas abas/janelas de chat abertas ao mesmo tempo com threadIds distintos e processa todas no queueRunner', async () => {
    vi.useFakeTimers();
    try {
      document.body.innerHTML = `
        <div id="mount_0_0_root">
          <div role="main">
            <div class="right-chat-pane">
              <h4>Carlos · Mouse Attack Shark X8</h4>
              <a href="/marketplace/item/111222333/">Mouse Attack Shark X8 R$ 180</a>
              <div role="grid">
                <div role="row" data-author="buyer"><div dir="auto">Ainda disponível?</div></div>
                <div role="row" aria-label="Você enviou"><div dir="auto">opa, tá disponível sim!</div></div>
              </div>
              <div contenteditable="true" role="textbox" aria-label="Escrever para Carlos · Mouse Attack Shark X8"></div>
            </div>
          </div>
          <div class="chat-dock">
            <div class="chat-popup" role="dialog">
              <h4>Maria · Teclado Ajazz AK820</h4>
              <a href="/marketplace/item/444555666/">Teclado Ajazz AK820 R$ 250</a>
              <div role="button" aria-label="Fechar bate-papo">X</div>
              <div role="grid">
                <div role="row" data-author="buyer"><div dir="auto">Faz entrega por Uber Flash?</div></div>
              </div>
              <div contenteditable="true" role="textbox" aria-label="Escrever para Maria · Teclado Ajazz AK820"></div>
            </div>
            <div class="chat-popup" role="dialog">
              <h4>Pedro · Fone KZ EDX</h4>
              <a href="/marketplace/item/777888999/">Fone KZ EDX R$ 70</a>
              <div role="button" aria-label="Fechar bate-papo">X</div>
              <div role="grid">
                <div role="row" data-author="buyer"><div dir="auto">Qual bairro fica?</div></div>
              </div>
              <div contenteditable="true" role="textbox" aria-label="Escrever para Pedro · Fone KZ EDX"></div>
            </div>
          </div>
        </div>
      `;

      const url = 'https://www.facebook.com/messages/t/999000111';
      const panes = findAllChatPanes(document);
      expect(panes).toHaveLength(3);

      const snapshots = extractAllThreadSnapshots(document, url);
      expect(snapshots).toHaveLength(3);
      expect(new Set(snapshots.map((s) => s.threadId)).size).toBe(3);
      expect(snapshots[0].threadId).toBe('999000111');
      expect(snapshots[1]).toMatchObject({
        buyerName: 'Maria',
        isMarketplace: true,
        lastMessageRole: 'buyer',
        lastBuyerMessageText: 'Faz entrega por Uber Flash?',
      });
      expect(snapshots[2]).toMatchObject({
        buyerName: 'Pedro',
        isMarketplace: true,
        lastMessageRole: 'buyer',
        lastBuyerMessageText: 'Qual bairro fica?',
      });

      const readySnapshots: string[] = [];
      const runner = new MarketplaceQueueRunner({
        getConfig: () => ({
          rules: { ...DEFAULT_AUTOMATION_RULES, enabled: true, debounceSeconds: 1 },
          overrides: {},
          autoCaptureStyle: false,
        }),
        onCandidateReady: (snap) => {
          readySnapshots.push(`${snap.buyerName}:${snap.lastBuyerMessageText}`);
        },
      });

      runner.triggerScanNow(false);
      await vi.advanceTimersByTimeAsync(1100);
      runner.stop();

      expect(readySnapshots).toEqual([
        'Maria:Faz entrega por Uber Flash?',
        'Pedro:Qual bairro fica?',
      ]);
    } finally {
      vi.useRealTimers();
    }
  });
});
