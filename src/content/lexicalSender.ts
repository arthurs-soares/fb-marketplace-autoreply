import { buildExtensionSentKey } from '../core/styleCollector';
import type { SelectorOverrides } from '../shared/types';
import { findAllChatPanes, queryFirstByKey } from './selectors';
import { extractAllThreadSnapshots, extractThreadSnapshot } from './threadParser';

export interface SendReplyParams {
  threadId: string;
  text: string;
  expectedLastBuyerHash?: string;
  minDelayMs: number;
  maxDelayMs: number;
  overrides?: SelectorOverrides;
  skipUserTypingCheck?: boolean;
}

export interface SendReplyOutcome {
  ok: boolean;
  error?: string;
  sentHash?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomBetween(min: number, max: number): number {
  const safeMin = Math.max(0, min);
  const safeMax = Math.max(safeMin, max);
  return Math.floor(safeMin + Math.random() * (safeMax - safeMin + 1));
}

export function isUserTypingInComposer(
  doc: Document,
  overrides?: SelectorOverrides
): boolean {
  const editor = queryFirstByKey(doc, 'composerInput', overrides);
  if (!editor) return false;
  const existingText = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  return existingText.length > 0;
}

export function insertTextIntoLexical(editor: HTMLElement, text: string): boolean {
  editor.focus();

  const selection = window.getSelection();
  if (selection) {
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
  }

  // Estratégia 1: ClipboardEvent('paste') — método mais confiável para Meta Lexical
  try {
    if (typeof DataTransfer !== 'undefined' && typeof ClipboardEvent !== 'undefined') {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      const pasteEvent = new ClipboardEvent('paste', {
        bubbles: true,
        cancelable: true,
        clipboardData: dt,
      });
      editor.dispatchEvent(pasteEvent);
    }
  } catch {
    // Segue para fallback
  }

  const afterPaste = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  if (afterPaste.length > 0) return true;

  // Estratégia 2: execCommand('insertText') + InputEvent
  try {
    if (typeof document.execCommand === 'function') {
      document.execCommand('insertText', false, text);
    }
  } catch {
    // Segue para fallback
  }

  const afterExec = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  if (afterExec.length > 0) return true;

  // Estratégia 3: beforeinput + input (Lexical InputEvent)
  try {
    const beforeInput = new InputEvent('beforeinput', {
      bubbles: true,
      cancelable: true,
      inputType: 'insertText',
      data: text,
    });
    editor.dispatchEvent(beforeInput);

    const inputEvt = new InputEvent('input', {
      bubbles: true,
      cancelable: false,
      inputType: 'insertText',
      data: text,
    });
    editor.dispatchEvent(inputEvt);
  } catch {
    // Último recurso
  }

  return (editor.textContent ?? '').replace(/\u200B/g, '').trim().length > 0;
}

function triggerSend(
  doc: Document,
  editor: HTMLElement,
  paneRoot: ParentNode = doc,
  overrides?: SelectorOverrides
): void {
  const sendBtn = queryFirstByKey(doc, 'sendButton', overrides, paneRoot);
  if (sendBtn && sendBtn.getAttribute('aria-disabled') !== 'true') {
    sendBtn.click();
    return;
  }

  // Fallback: Enter no editor Lexical (funciona mesmo quando o botão Enviar muda de aria-label)
  editor.focus();
  const enterDown = new KeyboardEvent('keydown', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  });
  editor.dispatchEvent(enterDown);

  const enterPress = new KeyboardEvent('keypress', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
  });
  editor.dispatchEvent(enterPress);

  const enterUp = new KeyboardEvent('keyup', {
    key: 'Enter',
    code: 'Enter',
    keyCode: 13,
    which: 13,
    bubbles: true,
  });
  editor.dispatchEvent(enterUp);
}

export async function sendMessageInActiveThread(
  doc: Document,
  url: string,
  params: SendReplyParams
): Promise<SendReplyOutcome> {
  const cleanText = params.text.trim();
  if (!cleanText) {
    return { ok: false, error: 'Texto da resposta está vazio.' };
  }

  // Revalida snapshot atual para evitar enviar na conversa errada ou após nova mensagem
  const snapshots = extractAllThreadSnapshots(doc, url, params.overrides);
  const currentSnapshot =
    snapshots.find((s) => s.threadId === params.threadId) ??
    extractThreadSnapshot(doc, url, params.overrides);
  if (!currentSnapshot.isMarketplace) {
    return { ok: false, error: 'Abortado: a conversa ativa não é do Facebook Marketplace.' };
  }
  if (currentSnapshot.threadId !== params.threadId) {
    return {
      ok: false,
      error: 'A conversa aberta na aba mudou antes do envio. Abra a conversa novamente.',
    };
  }
  if (
    params.expectedLastBuyerHash &&
    currentSnapshot.lastBuyerMessageHash &&
    currentSnapshot.lastBuyerMessageHash !== params.expectedLastBuyerHash
  ) {
    return {
      ok: false,
      error: 'O comprador enviou uma nova mensagem enquanto a resposta era preparada.',
    };
  }

  const panes = findAllChatPanes(doc, params.overrides);
  const matchedIndex = snapshots.findIndex((s) => s.threadId === params.threadId);
  const targetPane = matchedIndex >= 0 ? panes[matchedIndex]?.pane : panes[0]?.pane;
  const editor =
    (matchedIndex >= 0 ? panes[matchedIndex]?.composer : undefined) ??
    queryFirstByKey(doc, 'composerInput', params.overrides);

  if (!editor) {
    return {
      ok: false,
      error: 'Caixa de digitação (Lexical) não encontrada no DOM. Use "Calibrar Seletores".',
    };
  }

  const existingEditorText = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  if (!params.skipUserTypingCheck && existingEditorText.length > 0) {
    return {
      ok: false,
      error: 'Você está digitando na caixa de mensagem; envio automático cancelado.',
    };
  }

  const inserted = insertTextIntoLexical(editor, cleanText);
  if (!inserted) {
    return {
      ok: false,
      error: 'Não foi possível inserir texto no editor Lexical do Facebook.',
    };
  }

  // Delay humanizado (mínimo 150ms para o Facebook renderizar o botão Enviar após o paste)
  const delayMs = Math.max(150, randomBetween(params.minDelayMs, params.maxDelayMs));
  await sleep(delayMs);

  // Última checagem anti-race-condition antes de disparar o envio
  const freshList = extractAllThreadSnapshots(doc, url, params.overrides);
  const preSendSnapshot =
    freshList.find((s) => s.threadId === params.threadId) ??
    extractThreadSnapshot(doc, url, params.overrides);
  if (
    params.expectedLastBuyerHash &&
    preSendSnapshot.lastBuyerMessageHash &&
    preSendSnapshot.lastBuyerMessageHash !== params.expectedLastBuyerHash
  ) {
    return {
      ok: false,
      error: 'Nova mensagem do comprador detectada imediatamente antes do envio.',
    };
  }

  triggerSend(doc, editor, targetPane ?? doc, params.overrides);
  await sleep(450);

  const remainingText = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  if (remainingText === cleanText) {
    // Segunda tentativa com Enter caso o botão tenha falhado
    editor.focus();
    editor.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        code: 'Enter',
        keyCode: 13,
        which: 13,
        bubbles: true,
        cancelable: true,
      })
    );
    await sleep(500);
  }

  const finalRemaining = (editor.textContent ?? '').replace(/\u200B/g, '').trim();
  if (finalRemaining === cleanText) {
    return {
      ok: false,
      error: 'O texto foi inserido, mas o envio não limpou a caixa de mensagem.',
    };
  }

  return {
    ok: true,
    sentHash: buildExtensionSentKey(params.threadId, cleanText),
  };
}
