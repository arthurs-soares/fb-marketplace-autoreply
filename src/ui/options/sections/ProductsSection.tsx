import {
  ChevronDown,
  Download,
  ExternalLink,
  FileText,
  Package,
  Paperclip,
  Plus,
  Sparkles,
  Square,
  Store,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { isProviderConfigured } from '../../../core/ai/provider';
import {
  buildPdfDocFromParsed,
  buildProductFromParsedPdf,
  type ParsedKitPdf,
} from '../../../core/pdf/kitAnuncioParser';
import { importPdfFile } from '../../../core/pdf/pdfExtractor';
import { extractListingId, normalizeText } from '../../../core/productMatcher';
import type { StudyProductResponseData } from '../../../shared/messages';
import { exportBackupJson, parseBackupJson } from '../../../shared/storage';
import type {
  ExtensionStorageState,
  ListingSyncStatus,
  MinPricePolicy,
  ProductItem,
  ProductStatus,
} from '../../../shared/types';
import { EmptyState, Field, Notice, Select, StatusDot } from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

interface ProductsSectionProps {
  state: ExtensionStorageState;
  mutate: (
    updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
  ) => Promise<ExtensionStorageState>;
}

function createEmptyProduct(): ProductItem {
  return {
    id: crypto.randomUUID(),
    title: 'Novo Produto',
    listingUrlOrId: '',
    matchKeywords: [],
    status: 'available',
    listedPrice: undefined,
    minPrice: undefined,
    minPricePolicy: 'never_reveal_auto',
    description: '',
    pickupOverride: '',
    deliveryOverride: '',
    faqs: [],
    pdfDocuments: [],
    updatedAt: Date.now(),
  };
}

function statusTone(status: ProductStatus): 'success' | 'warning' | 'danger' {
  if (status === 'available') return 'success';
  if (status === 'reserved') return 'warning';
  return 'danger';
}

function statusLabel(status: ProductStatus): string {
  if (status === 'available') return 'Disponível';
  if (status === 'reserved') return 'Reservado';
  return 'Vendido';
}

function formatSyncPhaseLabel(sync: ListingSyncStatus): string {
  switch (sync.phase) {
    case 'fetching_details':
      return `Lendo descrição ${Math.min(sync.processedCount + 1, Math.max(sync.totalToProcess, 1))}/${sync.totalToProcess}${
        sync.currentListingTitle ? `: ${sync.currentListingTitle}` : ''
      }`;
    case 'studying_ai':
      return `Organizando com IA (${Math.min(sync.studiedCount + 1, Math.max(sync.studyTotal, 1))}/${sync.studyTotal})${
        sync.currentListingTitle ? `: ${sync.currentListingTitle}` : ''
      }`;
    default:
      return 'Importando anúncios selecionados...';
  }
}

function computeSyncProgressPct(sync: ListingSyncStatus): number {
  if (sync.phase === 'fetching_details') {
    const ratio = sync.totalToProcess > 0 ? sync.processedCount / sync.totalToProcess : 1;
    const maxPart = sync.autoStudyWithAI ? 65 : 95;
    return Math.min(98, Math.round(5 + ratio * maxPart));
  }
  if (sync.phase === 'studying_ai') {
    const ratio = sync.studyTotal > 0 ? sync.studiedCount / sync.studyTotal : 1;
    return Math.min(99, Math.round(70 + ratio * 29));
  }
  return 100;
}

function formatSyncSummaryText(sync: ListingSyncStatus): string {
  const parts: string[] = [];
  if (sync.createdCount > 0) parts.push(`${sync.createdCount} criado(s)`);
  if (sync.updatedCount > 0) parts.push(`${sync.updatedCount} atualizado(s)`);
  if (sync.unchangedCount > 0) parts.push(`${sync.unchangedCount} sem alterações`);
  if (sync.studiedCount > 0) parts.push(`${sync.studiedCount} organizado(s) pela IA`);
  if (sync.skippedSoldCount > 0 || sync.skippedDraftCount > 0) {
    const skipped: string[] = [];
    if (sync.skippedSoldCount > 0) skipped.push(`${sync.skippedSoldCount} vendido(s)`);
    if (sync.skippedDraftCount > 0) skipped.push(`${sync.skippedDraftCount} rascunho(s)`);
    parts.push(`ignorados: ${skipped.join(', ')}`);
  }
  if (sync.failedCount > 0) parts.push(`${sync.failedCount} aviso(s)`);
  return parts.length > 0 ? parts.join(' · ') : 'Nenhum item alterado.';
}

function findMatchingProductIndex(
  products: ProductItem[],
  parsedTitle: string,
  fileName: string,
  sku?: string
): number {
  const normTitle = normalizeText(parsedTitle);
  const normSku = sku ? normalizeText(sku) : '';

  return products.findIndex((p) => {
    if (normSku && (p.pdfDocuments ?? []).some((d) => d.sku && normalizeText(d.sku) === normSku)) {
      return true;
    }
    if ((p.pdfDocuments ?? []).some((d) => d.fileName.toLowerCase() === fileName.toLowerCase())) {
      return true;
    }
    return Boolean(normTitle && normalizeText(p.title) === normTitle);
  });
}

export function ProductsSection({ state, mutate }: ProductsSectionProps) {
  const [selectedId, setSelectedId] = useState<string | null>(state.products[0]?.id ?? null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'warning' | 'err'; text: string } | null>(
    null
  );
  const [importingPdf, setImportingPdf] = useState(false);
  const [openingPicker, setOpeningPicker] = useState(false);
  const [studyingId, setStudyingId] = useState<string | null>(null);
  const [studyProgress, setStudyProgress] = useState<string | null>(null);
  const aiReady = isProviderConfigured(state.provider);
  const listingSync = state.listingSync;

  const jsonInputRef = useRef<HTMLInputElement>(null);
  const pdfBatchInputRef = useRef<HTMLInputElement>(null);
  const pdfAttachInputRef = useRef<HTMLInputElement>(null);

  const selectedProduct =
    state.products.find((p) => p.id === selectedId) ?? state.products[0] ?? null;

  // Texto bruto de palavras-chave permite digitar vírgulas e espaços livremente
  const [keywordsDraft, setKeywordsDraft] = useState('');
  useEffect(() => {
    setKeywordsDraft(selectedProduct ? selectedProduct.matchKeywords.join(', ') : '');
    // Ressincroniza ao trocar de produto, após estudo com IA ou após sincronização do Facebook
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedProduct?.id, selectedProduct?.lastStudiedAt, selectedProduct?.syncedFromMarketplaceAt]);

  const handleAdd = async () => {
    const prod = createEmptyProduct();
    await mutate((draft) => {
      draft.products.unshift(prod);
    });
    setSelectedId(prod.id);
  };

  const handleDelete = async (id: string) => {
    await mutate((draft) => {
      draft.products = draft.products.filter((p) => p.id !== id);
    });
    setSelectedId(null);
  };

  const updateProduct = (id: string, fn: (prod: ProductItem) => void) => {
    void mutate((draft) => {
      const target = draft.products.find((p) => p.id === id);
      if (target) {
        fn(target);
        target.updatedAt = Date.now();
      }
    });
  };

  const handleExport = () => {
    const json = exportBackupJson(state, false);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `marketplace-autoreply-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportJson = async (file: File) => {
    try {
      const text = await file.text();
      await mutate((draft) => parseBackupJson(text, draft));
      setFeedback({ type: 'ok', text: 'Backup importado.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao importar JSON.',
      });
    }
  };

  const handleBatchImportPdfs = async (files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setImportingPdf(true);
    setFeedback(null);

    let createdCount = 0;
    let updatedCount = 0;
    let pendingChecksCount = 0;
    let lastProductId: string | null = null;
    const errors: string[] = [];

    const parsedList: ParsedKitPdf[] = [];
    for (const file of list) {
      try {
        const parsed = await importPdfFile(file);
        parsedList.push(parsed);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : `Erro em ${file.name}`);
      }
    }

    const touchedIds: string[] = [];
    if (parsedList.length > 0) {
      await mutate((draft) => {
        for (const parsed of parsedList) {
          if (parsed.pendingChecks.length > 0) pendingChecksCount++;
          const idx = findMatchingProductIndex(
            draft.products,
            parsed.title,
            parsed.fileName,
            parsed.sku
          );
          const doc = buildPdfDocFromParsed(parsed);

          if (idx >= 0) {
            const existing = draft.products[idx];
            // Atualiza contexto sem apagar preço anunciado, valor mínimo, status ou FAQs do usuário
            existing.description = parsed.description;
            const existingDocs = (existing.pdfDocuments ?? []).filter(
              (d) => d.fileName.toLowerCase() !== parsed.fileName.toLowerCase()
            );
            existing.pdfDocuments = [doc, ...existingDocs];
            if (existing.matchKeywords.length === 0 && parsed.matchKeywords.length > 0) {
              existing.matchKeywords = parsed.matchKeywords;
            }
            existing.updatedAt = Date.now();
            lastProductId = existing.id;
            touchedIds.push(existing.id);
            updatedCount++;
          } else {
            const created = buildProductFromParsedPdf(parsed);
            draft.products.unshift(created);
            lastProductId = created.id;
            touchedIds.push(created.id);
            createdCount++;
          }
        }
      });
    }

    setImportingPdf(false);
    if (lastProductId) setSelectedId(lastProductId);

    // Se a IA estiver conectada, estuda automaticamente cada produto importado/atualizado
    let studiedCount = 0;
    const studyErrors: string[] = [];
    if (aiReady && touchedIds.length > 0) {
      for (let i = 0; i < touchedIds.length; i++) {
        const pid = touchedIds[i];
        setStudyingId(pid);
        setStudyProgress(
          touchedIds.length > 1
            ? `Estudando com IA (${i + 1}/${touchedIds.length})...`
            : 'Estudando produto com IA...'
        );
        const resp = await sendRuntimeMessage<StudyProductResponseData>({
          type: 'STUDY_PRODUCT_WITH_AI',
          payload: { productId: pid },
        });
        if (resp.ok) {
          studiedCount++;
        } else {
          studyErrors.push(resp.error);
        }
      }
      setStudyingId(null);
      setStudyProgress(null);
    }

    if (errors.length > 0 && parsedList.length === 0) {
      setFeedback({ type: 'err', text: errors.join(' · ') });
      return;
    }

    const parts: string[] = [];
    if (createdCount > 0) {
      parts.push(`${createdCount} criado${createdCount > 1 ? 's' : ''}`);
    }
    if (updatedCount > 0) {
      parts.push(`${updatedCount} atualizado${updatedCount > 1 ? 's' : ''}`);
    }
    if (studiedCount > 0) {
      parts.push(`${studiedCount} organizado${studiedCount > 1 ? 's' : ''} pela IA`);
    } else if (!aiReady && touchedIds.length > 0) {
      parts.push('conecte a IA para organizar automaticamente');
    }
    if (pendingChecksCount > 0) {
      parts.push(`${pendingChecksCount} com item [Conferir...]`);
    }
    if (errors.length > 0 || studyErrors.length > 0) {
      parts.push(`${errors.length + studyErrors.length} falha(s)`);
    }

    setFeedback({
      type:
        errors.length > 0 || studyErrors.length > 0 || pendingChecksCount > 0 ? 'warning' : 'ok',
      text: `PDF importado: ${parts.join(' · ')}.${studyErrors[0] ? ` (${studyErrors[0]})` : ''}`,
    });
  };

  const handleOpenListingPicker = async () => {
    setFeedback(null);
    setOpeningPicker(true);
    const resp = await sendRuntimeMessage({ type: 'OPEN_LISTING_PICKER' });
    setOpeningPicker(false);
    if (!resp.ok) {
      setFeedback({ type: 'err', text: resp.error });
    }
  };

  const handleStopListingsSync = async () => {
    await sendRuntimeMessage({ type: 'STOP_LISTINGS_SYNC' });
  };

  const handleDismissSyncSummary = () => {
    void mutate((draft) => {
      draft.listingSync.phase = 'idle';
      draft.listingSync.lastError = null;
      draft.listingSync.lastFinishedAt = undefined;
    });
  };

  const handleStudyProduct = async (productId: string) => {
    setStudyingId(productId);
    setStudyProgress('Estudando produto com IA...');
    setFeedback(null);
    const resp = await sendRuntimeMessage<StudyProductResponseData>({
      type: 'STUDY_PRODUCT_WITH_AI',
      payload: { productId },
    });
    setStudyingId(null);
    setStudyProgress(null);

    if (resp.ok) {
      setFeedback({
        type: (resp.data.product.aiPendingItems?.length ?? 0) > 0 ? 'warning' : 'ok',
        text: `Organizado em ${resp.data.latencyMs}ms · ${resp.data.summary}`,
      });
    } else {
      setFeedback({ type: 'err', text: resp.error });
    }
  };

  const handleAttachPdfToProduct = async (productId: string, files: FileList) => {
    const list = Array.from(files);
    if (list.length === 0) return;

    setImportingPdf(true);
    setFeedback(null);

    try {
      const parsedList: ParsedKitPdf[] = [];
      for (const file of list) {
        parsedList.push(await importPdfFile(file));
      }

      await mutate((draft) => {
        const target = draft.products.find((p) => p.id === productId);
        if (!target) return;

        const docs = [...(target.pdfDocuments ?? [])];
        for (const parsed of parsedList) {
          const newDoc = buildPdfDocFromParsed(parsed);
          const filtered = docs.filter(
            (d) => d.fileName.toLowerCase() !== parsed.fileName.toLowerCase()
          );
          filtered.unshift(newDoc);
          docs.splice(0, docs.length, ...filtered);

          if (!target.description.trim()) {
            target.description = parsed.description;
          }
          if (target.matchKeywords.length === 0 && parsed.matchKeywords.length > 0) {
            target.matchKeywords = parsed.matchKeywords;
          }
        }
        target.pdfDocuments = docs;
        target.updatedAt = Date.now();
      });

      setImportingPdf(false);

      if (aiReady) {
        await handleStudyProduct(productId);
        return;
      }

      const hasPending = parsedList.some((p) => p.pendingChecks.length > 0);
      setFeedback({
        type: hasPending ? 'warning' : 'ok',
        text: hasPending
          ? `${parsedList.length} PDF anexado. Há trechos [Conferir...] — a IA escalará perguntas sobre eles até você confirmar.`
          : `${parsedList.length} PDF${parsedList.length > 1 ? 's anexados' : ' anexado'} ao produto.`,
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao ler o arquivo PDF.',
      });
    } finally {
      setImportingPdf(false);
    }
  };

  return (
    <section className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 className="text-base font-semibold tracking-tight text-zinc-100">Produtos</h2>
          <p className="text-xs text-zinc-500">
            Selecione seus anúncios direto no Facebook, importe PDFs ou cadastre manualmente para dar contexto à IA.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {listingSync.running ? (
            <button
              type="button"
              onClick={() => void handleStopListingsSync()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-amber-400/30 bg-amber-400/10 px-2.5 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/20"
            >
              <Square className="h-3 w-3 fill-current" />
              Cancelar importação
            </button>
          ) : (
            <button
              type="button"
              disabled={importingPdf || studyingId !== null || openingPicker}
              onClick={() => void handleOpenListingPicker()}
              title="Abre seus anúncios no Facebook Marketplace com checkboxes em cada card para escolher quais importar"
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#16161a] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/[0.22] hover:text-white disabled:opacity-40"
            >
              <Store className="h-3.5 w-3.5" />
              {openingPicker ? 'Abrindo Facebook...' : 'Selecionar no Facebook'}
            </button>
          )}

          <button
            type="button"
            disabled={importingPdf || listingSync.running}
            onClick={() => pdfBatchInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#16161a] px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-white/[0.22] hover:text-white disabled:opacity-40"
          >
            <FileText className="h-3.5 w-3.5" />
            {importingPdf ? 'Lendo PDF...' : studyProgress ?? 'Importar PDF'}
          </button>
          <input
            ref={pdfBatchInputRef}
            type="file"
            accept=".pdf,application/pdf"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handleBatchImportPdfs(e.target.files);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            title="Exportar JSON"
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#121215] px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-white/[0.16] hover:text-zinc-100"
          >
            <Download className="h-3.5 w-3.5" />
            Exportar
          </button>

          <button
            type="button"
            title="Importar JSON"
            onClick={() => jsonInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#121215] px-2.5 py-1.5 text-xs text-zinc-400 transition hover:border-white/[0.16] hover:text-zinc-100"
          >
            <Upload className="h-3.5 w-3.5" />
            JSON
          </button>
          <input
            ref={jsonInputRef}
            type="file"
            accept="application/json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) void handleImportJson(file);
              e.target.value = '';
            }}
          />

          <button
            type="button"
            onClick={() => void handleAdd()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3 py-1.5 text-xs font-medium text-[#0b0b0d] transition hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Novo
          </button>
        </div>
      </header>

      {listingSync.running && (
        <div className="space-y-2.5 rounded-xl border border-emerald-400/25 bg-[#121215] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <StatusDot tone="success" pulse />
              <span className="truncate text-xs font-medium text-zinc-100">
                {formatSyncPhaseLabel(listingSync)}
              </span>
            </div>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              {computeSyncProgressPct(listingSync)}%
            </span>
          </div>

          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
            <div
              className="h-full rounded-full bg-emerald-400/80 transition-all duration-300"
              style={{ width: `${computeSyncProgressPct(listingSync)}%` }}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-500 tabular-nums">
            <span>
              {listingSync.createdCount} criado(s) · {listingSync.updatedCount} atualizado(s) ·{' '}
              {listingSync.unchangedCount} sem alterações
              {listingSync.studiedCount > 0 ? ` · ${listingSync.studiedCount} com IA` : ''}
            </span>
            <span>Você pode acompanhar ou cancelar também pela barra na aba do Facebook.</span>
          </div>
        </div>
      )}

      {!listingSync.running &&
        (listingSync.phase === 'completed' ||
          listingSync.phase === 'cancelled' ||
          listingSync.phase === 'error') && (
          <Notice
            tone={
              listingSync.phase === 'error'
                ? 'error'
                : listingSync.phase === 'cancelled' || listingSync.failedCount > 0 || Boolean(listingSync.lastError)
                  ? 'warning'
                  : 'success'
            }
            onDismiss={handleDismissSyncSummary}
          >
            {listingSync.phase === 'error' ? (
              <span>
                <span className="font-medium">Erro ao sincronizar anúncios:</span>{' '}
                {listingSync.lastError}
              </span>
            ) : listingSync.phase === 'cancelled' ? (
              <span>
                <span className="font-medium">Sincronização cancelada:</span>{' '}
                {formatSyncSummaryText(listingSync)}
              </span>
            ) : (
              <span>
                <span className="font-medium">Sincronização concluída:</span>{' '}
                {listingSync.lastError || formatSyncSummaryText(listingSync)}
              </span>
            )}
          </Notice>
        )}

      {studyProgress && (
        <Notice tone="info">{studyProgress}</Notice>
      )}

      {feedback && (
        <Notice
          tone={
            feedback.type === 'ok'
              ? 'success'
              : feedback.type === 'warning'
                ? 'warning'
                : 'error'
          }
          onDismiss={() => setFeedback(null)}
        >
          {feedback.text}
        </Notice>
      )}

      {state.products.length === 0 ? (
        <EmptyState
          icon={<Package className="h-6 w-6 stroke-[1.5]" />}
          title="Nenhum produto cadastrado"
          description="Escolha os anúncios direto na sua página do Facebook Marketplace, importe PDFs de Kit de Anúncio ou crie manualmente."
          action={
            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                disabled={listingSync.running || openingPicker}
                onClick={() => void handleOpenListingPicker()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-medium text-[#0b0b0d] transition hover:bg-white disabled:opacity-40"
              >
                <Store className="h-3.5 w-3.5" />
                {openingPicker ? 'Abrindo...' : 'Selecionar no Facebook'}
              </button>
              <button
                type="button"
                disabled={importingPdf || listingSync.running}
                onClick={() => pdfBatchInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121215] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/[0.2] disabled:opacity-40"
              >
                <FileText className="h-3.5 w-3.5" />
                Importar PDF
              </button>
              <button
                type="button"
                onClick={() => void handleAdd()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#121215] px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-white/[0.2]"
              >
                <Plus className="h-3.5 w-3.5" />
                Criar manual
              </button>
            </div>
          }
        />
      ) : (
        <div className="grid gap-4 lg:grid-cols-12">
          {/* List */}
          <div className="divide-y divide-white/[0.06] self-start overflow-hidden rounded-xl border border-white/[0.08] bg-[#121215] lg:col-span-4">
            {state.products.map((prod) => {
              const isSelected = selectedProduct?.id === prod.id;
              const pdfCount = prod.pdfDocuments?.length ?? 0;
              const hasListingId = Boolean(extractListingId(prod.listingUrlOrId));
              return (
                <button
                  key={prod.id}
                  type="button"
                  onClick={() => setSelectedId(prod.id)}
                  className={`flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition ${
                    isSelected ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="min-w-0">
                    <div
                      className={`truncate text-xs font-medium ${
                        isSelected ? 'text-zinc-100' : 'text-zinc-300'
                      }`}
                    >
                      {prod.title || 'Sem título'}
                    </div>
                    <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-500">
                      <StatusDot tone={statusTone(prod.status)} />
                      <span>{statusLabel(prod.status)}</span>
                      {prod.listedPrice !== undefined && (
                        <span className="tabular-nums">· R$ {prod.listedPrice}</span>
                      )}
                      {hasListingId && (
                        <span
                          title="Vinculado a um anúncio do Facebook Marketplace"
                          className="inline-flex items-center gap-0.5 text-emerald-400/80"
                        >
                          · <Store className="h-2.5 w-2.5" />
                        </span>
                      )}
                      {pdfCount > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-zinc-400">
                          · <FileText className="h-2.5 w-2.5" />
                          {pdfCount}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Editor */}
          {selectedProduct && (
            <div className="space-y-5 rounded-xl border border-white/[0.08] bg-[#121215] p-5 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] pb-3">
                <div className="min-w-0">
                  <h3 className="truncate text-[13px] font-medium text-zinc-100">
                    {selectedProduct.title || 'Editar produto'}
                  </h3>
                  {(selectedProduct.lastStudiedAt || selectedProduct.syncedFromMarketplaceAt) && (
                    <p className="mt-0.5 font-mono text-[10px] text-zinc-500 tabular-nums">
                      {selectedProduct.syncedFromMarketplaceAt && (
                        <>
                          Sincronizado em{' '}
                          {new Date(selectedProduct.syncedFromMarketplaceAt).toLocaleString('pt-BR', {
                            day: '2-digit',
                            month: '2-digit',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                          {selectedProduct.lastStudiedAt ? ' · ' : ''}
                        </>
                      )}
                      {selectedProduct.lastStudiedAt && (
                        <>
                          Organizado por {selectedProduct.lastStudiedModel ?? 'IA'} às{' '}
                          {new Date(selectedProduct.lastStudiedAt).toLocaleTimeString('pt-BR', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </>
                      )}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  {extractListingId(selectedProduct.listingUrlOrId) && (
                    <a
                      href={`https://www.facebook.com/marketplace/item/${extractListingId(selectedProduct.listingUrlOrId)}/`}
                      target="_blank"
                      rel="noreferrer"
                      title="Abrir anúncio no Facebook Marketplace"
                      className="inline-flex items-center gap-1 rounded-lg border border-white/[0.1] bg-[#18181c] px-2 py-1 text-[11px] text-zinc-300 transition hover:border-white/[0.22] hover:text-white"
                    >
                      <ExternalLink className="h-3 w-3" />
                      Ver anúncio
                    </a>
                  )}
                  <button
                    type="button"
                    disabled={studyingId !== null || importingPdf || listingSync.running || !aiReady}
                    title={
                      aiReady
                        ? 'A IA lê a descrição e PDFs anexados e preenche título, keywords, ficha limpa e FAQs'
                        : 'Conecte um provedor de IA em IA & Modelos'
                    }
                    onClick={() => void handleStudyProduct(selectedProduct.id)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.12] bg-[#18181c] px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition hover:border-white/[0.24] hover:text-white disabled:opacity-40"
                  >
                    <Sparkles className="h-3 w-3" />
                    {studyingId === selectedProduct.id ? 'Estudando...' : 'Estudar com IA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(selectedProduct.id)}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-500 transition hover:bg-rose-500/10 hover:text-rose-300"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remover
                  </button>
                </div>
              </div>

              {selectedProduct.aiPendingItems && selectedProduct.aiPendingItems.length > 0 && (
                <Notice
                  tone="warning"
                  onDismiss={() =>
                    updateProduct(selectedProduct.id, (p) => {
                      p.aiPendingItems = [];
                    })
                  }
                >
                  <span className="font-medium">Revisar antes de ativar:</span>{' '}
                  {selectedProduct.aiPendingItems.join(' · ')}
                </Notice>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Título do anúncio" className="sm:col-span-2">
                  <input
                    type="text"
                    value={selectedProduct.title}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.title = e.target.value;
                      })
                    }
                    placeholder="Ex: Mouse Gamer Sem Fio Attack Shark X8 Plus"
                    className="w-full px-3 py-2 text-xs"
                  />
                </Field>

                <Field label="Link ou ID (opcional)">
                  <input
                    type="text"
                    value={selectedProduct.listingUrlOrId}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.listingUrlOrId = e.target.value;
                      })
                    }
                    placeholder="facebook.com/marketplace/item/..."
                    className="w-full px-3 py-2 text-xs"
                  />
                </Field>

                <Field label="Status">
                  <Select<ProductStatus>
                    value={selectedProduct.status}
                    onChange={(next) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.status = next;
                      })
                    }
                    options={[
                      { value: 'available', label: 'Disponível' },
                      { value: 'reserved', label: 'Reservado' },
                      { value: 'sold', label: 'Vendido' },
                    ]}
                  />
                </Field>

                <Field label="Palavras-chave (vírgula)" className="sm:col-span-2">
                  <input
                    type="text"
                    value={keywordsDraft}
                    onChange={(e) => {
                      const raw = e.target.value;
                      setKeywordsDraft(raw);
                      updateProduct(selectedProduct.id, (p) => {
                        p.matchKeywords = raw
                          .split(',')
                          .map((s) => s.trim())
                          .filter(Boolean);
                      });
                    }}
                    placeholder="attack shark x8 plus, x8 plus preto"
                    className="w-full px-3 py-2 text-xs"
                  />
                </Field>

                <Field label="Preço anunciado (R$)">
                  <input
                    type="number"
                    min={0}
                    value={selectedProduct.listedPrice ?? ''}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.listedPrice = e.target.value === '' ? undefined : Number(e.target.value);
                      })
                    }
                    placeholder="230"
                    className="w-full px-3 py-2 text-xs tabular-nums"
                  />
                </Field>

                <Field label="Valor mínimo (R$)">
                  <input
                    type="number"
                    min={0}
                    value={selectedProduct.minPrice ?? ''}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.minPrice = e.target.value === '' ? undefined : Number(e.target.value);
                      })
                    }
                    placeholder="200"
                    className="w-full px-3 py-2 text-xs tabular-nums"
                  />
                </Field>

                <Field label="Política de valor mínimo" className="sm:col-span-2">
                  <Select<MinPricePolicy>
                    value={selectedProduct.minPricePolicy}
                    onChange={(next) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.minPricePolicy = next;
                      })
                    }
                    options={[
                      {
                        value: 'never_reveal_auto',
                        label: 'Nunca revelar (escalar abaixo do mínimo)',
                      },
                      {
                        value: 'counter_offer',
                        label: 'Fazer contraproposta no mínimo',
                      },
                      {
                        value: 'only_if_asked',
                        label: 'Informar somente se perguntarem',
                      },
                    ]}
                  />
                </Field>

                <Field
                  label="Descrição e detalhes"
                  hint="Estado, acessórios, especificações. Preenchida automaticamente ao importar PDF."
                  className="sm:col-span-2"
                >
                  <textarea
                    rows={5}
                    value={selectedProduct.description}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.description = e.target.value;
                      })
                    }
                    placeholder="Descreva o que a IA pode responder com segurança..."
                    className="w-full px-3 py-2 text-xs leading-relaxed"
                  />
                </Field>

                <Field label="Retirada específica">
                  <input
                    type="text"
                    value={selectedProduct.pickupOverride}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.pickupOverride = e.target.value;
                      })
                    }
                    placeholder="Padrão do perfil"
                    className="w-full px-3 py-2 text-xs"
                  />
                </Field>

                <Field label="Entrega específica">
                  <input
                    type="text"
                    value={selectedProduct.deliveryOverride}
                    onChange={(e) =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.deliveryOverride = e.target.value;
                      })
                    }
                    placeholder="Padrão do perfil"
                    className="w-full px-3 py-2 text-xs"
                  />
                </Field>
              </div>

              {/* PDF Context Documents */}
              <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-xs font-medium text-zinc-300">PDFs de contexto</h4>
                  <button
                    type="button"
                    disabled={importingPdf}
                    onClick={() => pdfAttachInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100 disabled:opacity-40"
                  >
                    <Paperclip className="h-3 w-3" />
                    {importingPdf ? 'Lendo...' : 'Anexar PDF'}
                  </button>
                  <input
                    ref={pdfAttachInputRef}
                    type="file"
                    accept=".pdf,application/pdf"
                    multiple
                    className="hidden"
                    onChange={(e) => {
                      if (e.target.files) {
                        void handleAttachPdfToProduct(selectedProduct.id, e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                </div>

                {(selectedProduct.pdfDocuments ?? []).length === 0 ? (
                  <p className="text-[11px] text-zinc-600">
                    Nenhum PDF anexado. Anexe manuais, fichas técnicas ou Kits de Anúncio.
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0b0b0d]">
                    {(selectedProduct.pdfDocuments ?? []).map((doc) => (
                      <div key={doc.id} className="px-3 py-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="h-3.5 w-3.5 shrink-0 text-zinc-500" />
                            <div className="min-w-0">
                              <div className="truncate text-xs font-medium text-zinc-200">
                                {doc.fileName}
                              </div>
                              <div className="font-mono text-[10px] text-zinc-500 tabular-nums">
                                {doc.pageCount} pág. · {doc.extractedText.length} chars
                                {doc.sku ? ` · ${doc.sku}` : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            title="Remover PDF"
                            onClick={() =>
                              updateProduct(selectedProduct.id, (p) => {
                                p.pdfDocuments = (p.pdfDocuments ?? []).filter(
                                  (item) => item.id !== doc.id
                                );
                              })
                            }
                            className="shrink-0 rounded-lg p-1 text-zinc-600 transition hover:bg-rose-500/10 hover:text-rose-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {doc.pendingChecks && doc.pendingChecks.length > 0 && (
                          <p className="text-[11px] leading-relaxed text-amber-300/85">
                            Pendente de conferência: {doc.pendingChecks.join(' · ')}
                          </p>
                        )}

                        <details className="group">
                          <summary className="inline-flex cursor-pointer list-none items-center gap-1 text-[11px] text-zinc-500 transition hover:text-zinc-300">
                            <ChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" />
                            Ver texto extraído
                          </summary>
                          <pre className="mt-2 max-h-40 overflow-y-auto whitespace-pre-wrap rounded-md border border-white/[0.05] bg-[#121215] p-2.5 font-sans text-[11px] leading-relaxed text-zinc-400">
                            {doc.extractedText}
                          </pre>
                        </details>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* FAQs */}
              <div className="space-y-2.5 border-t border-white/[0.06] pt-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-medium text-zinc-300">FAQ do produto</h4>
                  <button
                    type="button"
                    onClick={() =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.faqs.push({ id: crypto.randomUUID(), question: '', answer: '' });
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] text-zinc-400 transition hover:bg-white/[0.06] hover:text-zinc-100"
                  >
                    <Plus className="h-3 w-3" />
                    Adicionar
                  </button>
                </div>

                {selectedProduct.faqs.length === 0 ? (
                  <p className="text-[11px] text-zinc-600">Nenhuma pergunta frequente adicionada.</p>
                ) : (
                  <div className="space-y-2">
                    {selectedProduct.faqs.map((faq, idx) => (
                      <div key={faq.id} className="grid gap-2 sm:grid-cols-12">
                        <input
                          type="text"
                          value={faq.question}
                          onChange={(e) =>
                            updateProduct(selectedProduct.id, (p) => {
                              p.faqs[idx].question = e.target.value;
                            })
                          }
                          placeholder="Pergunta"
                          className="px-3 py-1.5 text-xs sm:col-span-5"
                        />
                        <input
                          type="text"
                          value={faq.answer}
                          onChange={(e) =>
                            updateProduct(selectedProduct.id, (p) => {
                              p.faqs[idx].answer = e.target.value;
                            })
                          }
                          placeholder="Resposta"
                          className="px-3 py-1.5 text-xs sm:col-span-6"
                        />
                        <button
                          type="button"
                          title="Remover FAQ"
                          onClick={() =>
                            updateProduct(selectedProduct.id, (p) => {
                              p.faqs.splice(idx, 1);
                            })
                          }
                          className="flex items-center justify-center rounded-lg p-1.5 text-zinc-600 transition hover:bg-rose-500/10 hover:text-rose-300 sm:col-span-1"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
