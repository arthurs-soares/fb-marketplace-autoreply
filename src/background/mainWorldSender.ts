import { buildExtensionSentKey } from '../core/styleCollector';
import type { SelectorOverrides } from '../shared/types';

export interface MainWorldSendArgs {
  text: string;
  minDelayMs: number;
  maxDelayMs: number;
  skipUserTypingCheck: boolean;
  composerOverride?: string;
  sendButtonOverride?: string;
  threadId?: string;
  buyerName?: string;
  listingTitle?: string;
  listingId?: string;
}

export interface MainWorldSendResult {
  ok: boolean;
  error?: string;
  insertMethod?: string;
  sendMethod?: string;
  sentHash?: string;
}

/**
 * Executado diretamente no MAIN WORLD da aba do Facebook via chrome.scripting.executeScript.
 * IMPORTANTE: função 100% autocontida (não pode referenciar variáveis externas).
 */
async function executeLexicalSendInPage(args: MainWorldSendArgs): Promise<MainWorldSendResult> {
  const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const cleanText = args.text.trim();
  if (!cleanText) return { ok: false, error: 'Texto da resposta está vazio.' };

  const lockWin = window as unknown as Record<string, number | undefined>;
  const LOCK_KEY = '__fbMarketplaceSendLockUntil__';
  const nowTs = Date.now();
  if (lockWin[LOCK_KEY] && lockWin[LOCK_KEY]! > nowTs) {
    return {
      ok: false,
      error: 'Outro envio já está em andamento nesta aba; envio duplicado bloqueado.',
    };
  }
  lockWin[LOCK_KEY] = nowTs + 15_000;

  try {
    const readEditorText = (el: HTMLElement): string =>
      (el.textContent ?? '').replace(/\u200B/g, '').trim();

    const isVisible = (el: HTMLElement): boolean => {
      const st = window.getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || st.opacity === '0') return false;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    };

    const queryAllVisible = (selectors: string[], root: ParentNode = document): HTMLElement[] => {
      const seen = new Set<HTMLElement>();
      const out: HTMLElement[] = [];
      for (const sel of selectors) {
        if (!sel) continue;
        try {
          for (const el of Array.from(root.querySelectorAll<HTMLElement>(sel))) {
            if (!seen.has(el) && isVisible(el)) {
              seen.add(el);
              out.push(el);
            }
          }
        } catch {
          // Ignora seletor inválido
        }
      }
      return out;
    };

    const queryFirstVisible = (selectors: string[], root: ParentNode = document): HTMLElement | null => {
      const all = queryAllVisible(selectors, root);
      return all[0] ?? null;
    };

    const findPaneForComposer = (comp: HTMLElement): HTMLElement => {
      const mainRoot = document.querySelector<HTMLElement>('div[role="main"]') ?? document.body;
      const insideMain = mainRoot !== document.body && mainRoot.contains(comp);
      const hasSidebar = (el: HTMLElement): boolean => {
        const sample = (el.textContent ?? '').slice(0, 450).toLowerCase();
        return (
          (sample.includes('caixa de entrada') && sample.includes('venda') && sample.includes('compra')) ||
          (sample.includes('inbox') && sample.includes('selling') && sample.includes('buying'))
        );
      };
      const hasCloseBtn = (el: HTMLElement): boolean =>
        Boolean(
          el.querySelector(
            '[role="button"][aria-label*="Fechar bate-papo" i], [role="button"][aria-label*="Close chat" i], button[aria-label*="Fechar bate-papo" i], button[aria-label*="Close chat" i]'
          )
        );

      let best: HTMLElement = comp.parentElement ?? mainRoot;
      let cur: HTMLElement | null = comp.parentElement;
      while (cur && cur !== document.body && cur !== document.documentElement) {
        if (cur.getAttribute('role') === 'dialog') return cur;
        const multiComposers = Array.from(
          cur.querySelectorAll<HTMLElement>('div[contenteditable="true"][role="textbox"]')
        ).filter(isVisible);
        if (multiComposers.length > 1) break;
        if (!insideMain) {
          if (mainRoot !== document.body && cur.contains(mainRoot)) break;
          if (hasCloseBtn(cur)) return cur;
        }
        if (hasSidebar(cur)) break;
        best = cur;
        if (cur === mainRoot) break;
        cur = cur.parentElement;
      }
      return best;
    };

    const composerSelectors = [
      args.composerOverride ?? '',
      'div[contenteditable="true"][role="textbox"][aria-label*="Escrever para" i]',
      'div[contenteditable="true"][role="textbox"][aria-label*="Mensagem" i]',
      'div[contenteditable="true"][role="textbox"][aria-label*="Message" i]',
      'div[contenteditable="true"][role="textbox"][aria-label*="Write to" i]',
      'div[role="main"] div[contenteditable="true"][role="textbox"]',
      'div[contenteditable="true"][role="textbox"]',
    ];

    const visibleComposers = queryAllVisible(composerSelectors);
    if (visibleComposers.length === 0) {
      return {
        ok: false,
        error: 'Caixa de digitação (Lexical) não encontrada no DOM.',
      };
    }

    let editor: HTMLElement | null = null;
    let targetPane: HTMLElement = document.body;

    if (visibleComposers.length === 1) {
      editor = visibleComposers[0];
      targetPane = findPaneForComposer(editor);
    } else {
      const buyerLower = (args.buyerName ?? '').trim().toLowerCase();
      const titlePrefix = (args.listingTitle ?? '').trim().toLowerCase().slice(0, 20);
      const threadId = (args.threadId ?? '').trim();
      const listingId = (args.listingId ?? '').trim();

      let bestScore = -1;
      for (const comp of visibleComposers) {
        const pane = findPaneForComposer(comp);
        let score = 0;

        if (threadId && !threadId.startsWith('thread_') && !threadId.startsWith('mkt_')) {
          if (pane.querySelector(`a[href*="/messages/t/${threadId}"], a[href*="/messages/e2ee/t/${threadId}"]`)) {
            score += 100;
          }
        }
        if (listingId && pane.querySelector(`a[href*="/marketplace/item/${listingId}"]`)) {
          score += 60;
        }

        const aria = (comp.getAttribute('aria-label') ?? '').toLowerCase();
        if (buyerLower && buyerLower !== 'comprador' && aria.includes(buyerLower)) {
          score += 50;
        }
        if (titlePrefix.length >= 4 && titlePrefix !== 'anúncio marketplace' && aria.includes(titlePrefix)) {
          score += 40;
        }

        const headerText = Array.from(pane.querySelectorAll<HTMLElement>('h1, h2, h3, h4, a[role="link"]'))
          .slice(0, 8)
          .map((el) => (el.textContent ?? '').toLowerCase())
          .join(' ');
        if (buyerLower && buyerLower !== 'comprador' && headerText.includes(buyerLower)) {
          score += 25;
        }
        if (titlePrefix.length >= 4 && titlePrefix !== 'anúncio marketplace' && headerText.includes(titlePrefix)) {
          score += 25;
        }
        if (score === 0) {
          const topText = (pane.textContent ?? '').slice(0, 220).toLowerCase();
          if (buyerLower && buyerLower !== 'comprador' && topText.includes(buyerLower)) {
            score += 10;
          }
          if (titlePrefix.length >= 4 && titlePrefix !== 'anúncio marketplace' && topText.includes(titlePrefix)) {
            score += 10;
          }
        }

        if (score > bestScore) {
          bestScore = score;
          editor = comp;
          targetPane = pane;
        }
      }

      if (!editor || bestScore <= 0) {
        return {
          ok: false,
          error:
            'Múltiplas abas de chat abertas e não foi possível identificar com segurança a caixa da conversa alvo.',
        };
      }
    }

    if (!args.skipUserTypingCheck && readEditorText(editor).length > 0) {
      return {
        ok: false,
        error: 'Você está digitando na caixa de mensagem; envio automático cancelado.',
      };
    }

    const focusEditor = () => {
      try {
        editor.scrollIntoView({ block: 'nearest' });
      } catch {
        // ignora
      }
      editor.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
      editor.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
      editor.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      editor.focus();

      const innerTarget = editor.querySelector('p') ?? editor;
      const sel = window.getSelection();
      if (sel) {
        const range = document.createRange();
        range.selectNodeContents(innerTarget);
        range.collapse(false);
        sel.removeAllRanges();
        sel.addRange(range);
      }
    };

    let insertMethod = '';

    // Estratégia 1: beforeinput insertFromPaste (nativo do Meta Lexical no MAIN WORLD)
    if (readEditorText(editor).length === 0) {
      focusEditor();
      try {
        if (typeof DataTransfer !== 'undefined') {
          const dt = new DataTransfer();
          dt.setData('text/plain', cleanText);
          const evt = new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertFromPaste',
            data: cleanText,
            dataTransfer: dt,
          });
          editor.dispatchEvent(evt);
        }
      } catch {
        // segue para próxima estratégia
      }
      await wait(220);
      if (readEditorText(editor).length > 0) {
        insertMethod = 'beforeinput_paste';
      }
    }

    // Estratégia 2: ClipboardEvent('paste') no MAIN WORLD
    if (!insertMethod && readEditorText(editor).length === 0) {
      focusEditor();
      try {
        if (typeof DataTransfer !== 'undefined' && typeof ClipboardEvent !== 'undefined') {
          const dt = new DataTransfer();
          dt.setData('text/plain', cleanText);
          const pasteEvt = new ClipboardEvent('paste', {
            bubbles: true,
            cancelable: true,
            clipboardData: dt,
          });
          editor.dispatchEvent(pasteEvt);
        }
      } catch {
        // segue
      }
      await wait(220);
      if (readEditorText(editor).length > 0) {
        insertMethod = 'clipboard_paste';
      }
    }

    // Estratégia 3: Chromium TextEvent ('textInput')
    if (!insertMethod && readEditorText(editor).length === 0) {
      focusEditor();
      try {
        const textEvt = document.createEvent('TextEvent') as Event & {
          initTextEvent?: (
            type: string,
            canBubble: boolean,
            cancelable: boolean,
            view: Window | null,
            data: string,
            inputMethod?: number,
            locale?: string
          ) => void;
        };
        if (typeof textEvt.initTextEvent === 'function') {
          textEvt.initTextEvent('textInput', true, true, window, cleanText, 0, 'pt-BR');
          editor.dispatchEvent(textEvt);
        }
      } catch {
        // segue
      }
      await wait(220);
      if (readEditorText(editor).length > 0) {
        insertMethod = 'text_input_event';
      }
    }

    // Estratégia 4: document.execCommand('insertText')
    if (!insertMethod && readEditorText(editor).length === 0) {
      focusEditor();
      try {
        document.execCommand('insertText', false, cleanText);
      } catch {
        // segue
      }
      await wait(220);
      if (readEditorText(editor).length > 0) {
        insertMethod = 'exec_command';
      }
    }

    // Estratégia 5: beforeinput insertText (sem disparar input duplicado)
    if (!insertMethod && readEditorText(editor).length === 0) {
      focusEditor();
      try {
        editor.dispatchEvent(
          new InputEvent('beforeinput', {
            bubbles: true,
            cancelable: true,
            inputType: 'insertText',
            data: cleanText,
          })
        );
      } catch {
        // segue
      }
      await wait(220);
      if (readEditorText(editor).length > 0) {
        insertMethod = 'beforeinput_insert_text';
      }
    }

    if (!insertMethod) {
      return {
        ok: false,
        error:
          'Não foi possível inserir texto no editor Lexical (todas as 5 estratégias retornaram campo vazio).',
      };
    }

    // Delay humanizado (também dá tempo ao Facebook renderizar o botão Enviar)
    const safeMin = Math.max(180, args.minDelayMs);
    const safeMax = Math.max(safeMin, args.maxDelayMs);
    const delayMs = Math.floor(safeMin + Math.random() * (safeMax - safeMin + 1));
    await wait(delayMs);

    const sendButtonSelectors = [
      args.sendButtonOverride ?? '',
      '[role="button"][aria-label*="Pressione Enter para enviar" i]',
      '[role="button"][aria-label*="Press enter to send" i]',
      '[role="button"][aria-label="Enviar" i]',
      '[role="button"][aria-label="Send" i]',
      'button[aria-label*="Enviar" i]:not([aria-label*="curtir" i]):not([aria-label*="like" i])',
      '[role="button"][aria-label*="Enviar" i]:not([aria-label*="curtir" i]):not([aria-label*="like" i]):not([aria-label*="áudio" i]):not([aria-label*="voz" i]):not([aria-label*="clip" i]):not([aria-label*="arquivo" i]):not([aria-label*="figurinha" i])',
      '[role="button"][aria-label*="Send" i]:not([aria-label*="like" i]):not([aria-label*="voice" i]):not([aria-label*="clip" i]):not([aria-label*="sticker" i])',
    ];

    const clickSendButton = (): boolean => {
      const btn = queryFirstVisible(sendButtonSelectors, targetPane);
      if (btn && btn.getAttribute('aria-disabled') !== 'true') {
        btn.click();
        return true;
      }
      return false;
    };

    const dispatchEnter = (): void => {
      editor.focus();
      const init: KeyboardEventInit = {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      };
      // Apenas keydown + keyup (sem keypress para não disparar envio duplicado no Lexical)
      editor.dispatchEvent(new KeyboardEvent('keydown', init));
      editor.dispatchEvent(new KeyboardEvent('keyup', init));
    };

    let sendMethod = '';
    if (clickSendButton()) {
      sendMethod = 'button';
    } else {
      dispatchEnter();
      sendMethod = 'enter';
    }

    // Espera 900ms para o Facebook concluir o envio e limpar a caixa (evita retry prematuro)
    await wait(900);

    // Só tenta método alternativo se o texto EXATO ainda estiver preso na caixa
    const afterFirstSend = readEditorText(editor);
    if (afterFirstSend.length > 0 && afterFirstSend === cleanText) {
      if (sendMethod === 'button') {
        dispatchEnter();
        sendMethod = 'button+enter';
      } else if (clickSendButton()) {
        sendMethod = 'enter+button';
      }
      await wait(700);
    }

    if (readEditorText(editor) === cleanText) {
      return {
        ok: false,
        insertMethod,
        sendMethod,
        error: `Texto inserido (${insertMethod}), mas a caixa não esvaziou após tentativa de envio (${sendMethod}).`,
      };
    }

    return {
      ok: true,
      insertMethod,
      sendMethod,
    };
  } finally {
    delete lockWin[LOCK_KEY];
  }
}

export async function sendReplyInMainWorld(
  tabId: number,
  threadId: string,
  text: string,
  options: {
    minDelayMs: number;
    maxDelayMs: number;
    skipUserTypingCheck: boolean;
    overrides?: SelectorOverrides;
    buyerName?: string;
    listingTitle?: string;
    listingId?: string;
  }
): Promise<MainWorldSendResult> {
  const results = await chrome.scripting.executeScript({
    target: { tabId },
    world: 'MAIN',
    func: executeLexicalSendInPage,
    args: [
      {
        text,
        minDelayMs: options.minDelayMs,
        maxDelayMs: options.maxDelayMs,
        skipUserTypingCheck: options.skipUserTypingCheck,
        composerOverride: options.overrides?.composerInput,
        sendButtonOverride: options.overrides?.sendButton,
        threadId,
        buyerName: options.buyerName,
        listingTitle: options.listingTitle,
        listingId: options.listingId,
      },
    ],
  });

  const outcome = results?.[0]?.result as MainWorldSendResult | undefined;
  if (!outcome) {
    return { ok: false, error: 'Script de envio no MAIN WORLD não retornou resultado.' };
  }

  if (outcome.ok) {
    outcome.sentHash = buildExtensionSentKey(threadId, text);
  }
  return outcome;
}
