import {
  Download,
  ExternalLink,
  FileText,
  Package,
  Paperclip,
  Plus,
  Search,
  Sparkles,
  Square,
  Store,
  Trash2,
  Upload,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import {
  Collapsible,
  EmptyState,
  Field,
  FilterChip,
  Notice,
  ProgressBar,
  SectionHeader,
  Select,
  StatusDot,
} from '../../components/Primitives';
import { sendRuntimeMessage } from '../../hooks/useExtensionState';

function PdfTextPreview({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Collapsible
      compact
      title="Ver texto extraído"
      open={open}
      onToggle={() => setOpen((v) => !v)}
    >
      <pre className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg border border-fb-divider-subtle bg-fb-surface p-2.5 font-sans text-[12px] leading-relaxed text-fb-secondary-text">
        {text}
      </pre>
    </Collapsible>
  );
}

interface ProductsSectionProps {
  state: ExtensionStorageState;
  mutate: (
    updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
  ) => Promise<ExtensionStorageState>;
  commitMutate?: (
    updater: (draft: ExtensionStorageState) => ExtensionStorageState | void
  ) => Promise<ExtensionStorageState>;
  hasUnsavedChanges?: boolean;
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

export function ProductsSection({
  state,
  mutate,
  commitMutate,
  hasUnsavedChanges = false,
}: ProductsSectionProps) {
  const persistMutate = commitMutate ?? mutate;
  const [selectedId, setSelectedId] = useState<string | null>(state.products[0]?.id ?? null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | ProductStatus>('all');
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

  const filteredProducts = useMemo(() => {
    const q = normalizeText(searchQuery);
    return state.products.filter((p) => {
      if (statusFilter !== 'all' && p.status !== statusFilter) return false;
      if (!q) return true;
      const haystack = normalizeText(
        `${p.title} ${p.matchKeywords.join(' ')} ${p.listingUrlOrId}`
      );
      return haystack.includes(q);
    });
  }, [state.products, searchQuery, statusFilter]);

  const selectedProduct =
    filteredProducts.find((p) => p.id === selectedId) ??
    state.products.find((p) => p.id === selectedId) ??
    filteredProducts[0] ??
    state.products[0] ??
    null;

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
    if (hasUnsavedChanges) {
      setFeedback({
        type: 'warning',
        text: 'Salve ou descarte as alterações pendentes em Produtos antes de importar JSON.',
      });
      return;
    }
    try {
      const text = await file.text();
      await persistMutate((draft) => parseBackupJson(text, draft));
      setFeedback({ type: 'ok', text: 'Backup importado.' });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao importar JSON.',
      });
    }
  };

  const handleBatchImportPdfs = async (files: FileList) => {
    if (hasUnsavedChanges) {
      setFeedback({
        type: 'warning',
        text: 'Salve ou descarte as alterações pendentes em Produtos antes de importar PDFs.',
      });
      return;
    }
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
      await persistMutate((draft) => {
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
    void persistMutate((draft) => {
      draft.listingSync.phase = 'idle';
      draft.listingSync.lastError = null;
      draft.listingSync.lastFinishedAt = undefined;
    });
  };

  const handleStudyProduct = async (productId: string) => {
    if (hasUnsavedChanges) {
      setFeedback({
        type: 'warning',
        text: 'Salve as alterações antes de estudar este produto com IA.',
      });
      return;
    }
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
    if (hasUnsavedChanges) {
      setFeedback({
        type: 'warning',
        text: 'Salve ou descarte as alterações pendentes em Produtos antes de anexar PDF.',
      });
      return;
    }
    const list = Array.from(files);
    if (list.length === 0) return;

    setImportingPdf(true);
    setFeedback(null);

    try {
      const parsedList: ParsedKitPdf[] = [];
      for (const file of list) {
        parsedList.push(await importPdfFile(file));
      }

      await persistMutate((draft) => {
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
    <section className="space-y-4">
      <SectionHeader
        title="Produtos"
        actions={
          <>
            {listingSync.running ? (
              <button
                type="button"
                onClick={() => void handleStopListingsSync()}
                className="fb-btn-warning-tint h-9 px-3.5 text-[13px]"
              >
                <Square className="h-3.5 w-3.5 fill-current" />
                Cancelar importação
              </button>
            ) : (
              <button
                type="button"
                disabled={importingPdf || studyingId !== null || openingPicker}
                onClick={() => void handleOpenListingPicker()}
                title="Abre seus anúncios no Facebook Marketplace com checkboxes em cada card para escolher quais importar"
                className="fb-btn-tint h-9 px-3.5 text-[13px]"
              >
                <Store className="h-4 w-4" />
                {openingPicker ? 'Abrindo Facebook...' : 'Selecionar no Facebook'}
              </button>
            )}

            <button
              type="button"
              disabled={importingPdf || listingSync.running}
              onClick={() => pdfBatchInputRef.current?.click()}
              className="fb-btn-secondary h-9 px-3.5 text-[13px]"
            >
              <FileText className="h-4 w-4" />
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
              onClick={() => void handleAdd()}
              className="fb-btn-primary h-9 px-4 text-[13px]"
            >
              <Plus className="h-4 w-4" />
              Novo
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
          </>
        }
      />

      {listingSync.running && (
        <div className="fb-card space-y-2.5 border-fb-blue/30 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <StatusDot tone="success" pulse />
              <span className="truncate text-[13px] font-bold text-fb-primary">
                {formatSyncPhaseLabel(listingSync)}
              </span>
            </div>
            <span className="text-[13px] font-semibold text-fb-blue-text tabular-nums">
              {computeSyncProgressPct(listingSync)}%
            </span>
          </div>

          <ProgressBar
            value={computeSyncProgressPct(listingSync)}
            label="Progresso da sincronização de anúncios"
          />

          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] text-fb-secondary-text tabular-nums">
            <span>
              {listingSync.createdCount} criado(s) · {listingSync.updatedCount} atualizado(s) ·{' '}
              {listingSync.unchangedCount} sem alterações
              {listingSync.studiedCount > 0 ? ` · ${listingSync.studiedCount} com IA` : ''}
            </span>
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
        <div className="space-y-3">
          <EmptyState
            icon={<Package className="h-6 w-6 text-fb-blue stroke-[1.75]" />}
            title="Nenhum produto cadastrado"
            action={
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  disabled={listingSync.running || openingPicker}
                  onClick={() => void handleOpenListingPicker()}
                  className="fb-btn-primary px-4 py-2 text-[13px]"
                >
                  <Store className="h-4 w-4" />
                  {openingPicker ? 'Abrindo...' : 'Selecionar no Facebook'}
                </button>
                <button
                  type="button"
                  disabled={importingPdf || listingSync.running}
                  onClick={() => pdfBatchInputRef.current?.click()}
                  className="fb-btn-secondary px-4 py-2 text-[13px]"
                >
                  <FileText className="h-4 w-4" />
                  Importar PDF
                </button>
                <button
                  type="button"
                  onClick={() => void handleAdd()}
                  className="fb-btn-secondary px-4 py-2 text-[13px]"
                >
                  <Plus className="h-4 w-4" />
                  Criar manual
                </button>
              </div>
            }
          />
          <div className="flex items-center justify-center gap-2 text-[12px] text-fb-secondary-text">
            <span>Já tem backup?</span>
            <button
              type="button"
              onClick={() => jsonInputRef.current?.click()}
              className="inline-flex items-center gap-1 font-semibold text-fb-blue-text hover:underline"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar JSON
            </button>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)] xl:grid-cols-[336px_minmax(0,1fr)]">
          {/* Lista de produtos sticky com busca em pílula e filtros de status (estilo /marketplace/you/selling) */}
          <div className="space-y-2.5 self-start lg:sticky lg:top-20">
            <div className="fb-card overflow-hidden">
              <div className="space-y-2 border-b border-fb-divider-subtle p-3">
                <div className="relative">
                  <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-fb-secondary-text" />
                  <input
                    type="text"
                    aria-label="Pesquisar produtos cadastrados"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Pesquisar produtos..."
                    className="fb-input-pill h-9 w-full pl-9 pr-3 text-[13px]"
                  />
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      ['all', 'Todos'],
                      ['available', 'Disponível'],
                      ['reserved', 'Reservado'],
                      ['sold', 'Vendido'],
                    ] as Array<['all' | ProductStatus, string]>
                  ).map(([key, label]) => (
                    <FilterChip
                      key={key}
                      size="sm"
                      active={statusFilter === key}
                      onClick={() => setStatusFilter(key)}
                    >
                      {label}
                    </FilterChip>
                  ))}
                </div>
              </div>

              <div className="max-h-[calc(100vh-16.5rem)] divide-y divide-fb-divider-subtle overflow-y-auto">
                {filteredProducts.length === 0 ? (
                  <div className="px-4 py-6 text-center text-[13px] text-fb-secondary-text">
                    Nenhum produto corresponde ao filtro.
                  </div>
                ) : (
                  filteredProducts.map((prod) => {
                    const isSelected = selectedProduct?.id === prod.id;
                    const pdfCount = prod.pdfDocuments?.length ?? 0;
                    const hasListingId = Boolean(extractListingId(prod.listingUrlOrId));
                    return (
                      <button
                        key={prod.id}
                        type="button"
                        aria-current={isSelected ? 'true' : undefined}
                        onClick={() => setSelectedId(prod.id)}
                        className={`flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition ${
                          isSelected ? 'bg-fb-active' : 'hover:bg-fb-hover'
                        }`}
                      >
                        <div className="min-w-0">
                          <div
                            className={`truncate text-[14px] font-semibold leading-[1.35] ${
                              isSelected ? 'text-fb-blue-text' : 'text-fb-primary'
                            }`}
                          >
                            {prod.title || 'Sem título'}
                          </div>
                          <div className="mt-1 flex items-center gap-1.5 text-[13px] text-fb-secondary-text">
                            <StatusDot tone={statusTone(prod.status)} />
                            <span>{statusLabel(prod.status)}</span>
                            {prod.listedPrice !== undefined && (
                              <span className="font-semibold text-fb-primary tabular-nums">
                                · R$ {prod.listedPrice}
                              </span>
                            )}
                            {hasListingId && (
                              <span
                                title="Vinculado a um anúncio do Facebook Marketplace"
                                className="inline-flex items-center gap-0.5 text-fb-blue"
                              >
                                · <Store className="h-3 w-3" />
                              </span>
                            )}
                            {pdfCount > 0 && (
                              <span className="inline-flex items-center gap-0.5 text-fb-secondary-text">
                                · <FileText className="h-3 w-3" />
                                {pdfCount}
                              </span>
                            )}
                          </div>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                title="Exportar backup completo em JSON"
                onClick={handleExport}
                className="fb-btn-secondary h-8 flex-1 px-2.5 text-[12px]"
              >
                <Download className="h-3.5 w-3.5" />
                Exportar JSON
              </button>
              <button
                type="button"
                title="Importar backup em JSON"
                onClick={() => jsonInputRef.current?.click()}
                className="fb-btn-secondary h-8 flex-1 px-2.5 text-[12px]"
              >
                <Upload className="h-3.5 w-3.5" />
                Importar JSON
              </button>
            </div>
          </div>

          {/* Editor do produto */}
          {selectedProduct && (
            <div className="fb-card space-y-4 p-4">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-fb-divider-subtle pb-3.5">
                <div className="min-w-0 flex-1">
                  <h3 className="truncate text-[17px] font-bold leading-[1.2] text-fb-primary">
                    {selectedProduct.title || 'Editar produto'}
                  </h3>
                  {(selectedProduct.lastStudiedAt || selectedProduct.syncedFromMarketplaceAt) && (
                    <p className="mt-0.5 text-[12px] text-fb-secondary-text tabular-nums">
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
                      className="fb-btn-secondary px-2.5 py-1.5 text-[12px]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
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
                    className="fb-btn-tint px-2.5 py-1.5 text-[12px]"
                  >
                    <Sparkles className="h-3.5 w-3.5" />
                    {studyingId === selectedProduct.id ? 'Estudando...' : 'Estudar com IA'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDelete(selectedProduct.id)}
                    className="fb-btn-danger-tint px-2.5 py-1.5 text-[12px]"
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
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={selectedProduct.title}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.title = e.target.value;
                        })
                      }
                      placeholder="Ex: Mouse Gamer Sem Fio Attack Shark X8 Plus"
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>

                <Field label="Link ou ID (opcional)">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={selectedProduct.listingUrlOrId}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.listingUrlOrId = e.target.value;
                        })
                      }
                      placeholder="facebook.com/marketplace/item/..."
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>

                <Field label="Status">
                  {(id) => (
                    <Select<ProductStatus>
                      id={id}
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
                  )}
                </Field>

                <Field label="Palavras-chave (vírgula)" className="sm:col-span-2">
                  {(id) => (
                    <input
                      id={id}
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
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>

                <Field label="Preço anunciado (R$)">
                  {(id) => (
                    <input
                      id={id}
                      type="number"
                      min={0}
                      value={selectedProduct.listedPrice ?? ''}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.listedPrice = e.target.value === '' ? undefined : Number(e.target.value);
                        })
                      }
                      placeholder="230"
                      className="w-full px-3 py-2 text-[13px] tabular-nums"
                    />
                  )}
                </Field>

                <Field label="Valor mínimo (R$)">
                  {(id) => (
                    <input
                      id={id}
                      type="number"
                      min={0}
                      value={selectedProduct.minPrice ?? ''}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.minPrice = e.target.value === '' ? undefined : Number(e.target.value);
                        })
                      }
                      placeholder="200"
                      className="w-full px-3 py-2 text-[13px] tabular-nums"
                    />
                  )}
                </Field>

                <Field
                  label="Política de valor mínimo"
                  className="sm:col-span-2"
                  disabled={selectedProduct.minPrice === undefined}
                >
                  {(id) => (
                    <Select<MinPricePolicy>
                      id={id}
                      disabled={selectedProduct.minPrice === undefined}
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
                  )}
                </Field>

                <Field
                  label="Descrição e detalhes"
                  className="sm:col-span-2"
                >
                  {(id) => (
                    <textarea
                      id={id}
                      rows={5}
                      value={selectedProduct.description}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.description = e.target.value;
                        })
                      }
                      placeholder="Descreva o que a IA pode responder com segurança..."
                      className="w-full px-3 py-2 text-[13px] leading-relaxed"
                    />
                  )}
                </Field>

                <Field label="Retirada específica">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={selectedProduct.pickupOverride}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.pickupOverride = e.target.value;
                        })
                      }
                      placeholder="Padrão do perfil"
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>

                <Field label="Entrega específica">
                  {(id) => (
                    <input
                      id={id}
                      type="text"
                      value={selectedProduct.deliveryOverride}
                      onChange={(e) =>
                        updateProduct(selectedProduct.id, (p) => {
                          p.deliveryOverride = e.target.value;
                        })
                      }
                      placeholder="Padrão do perfil"
                      className="w-full px-3 py-2 text-[13px]"
                    />
                  )}
                </Field>
              </div>

              {/* PDF Context Documents */}
              <div className="space-y-2.5 border-t border-fb-divider-subtle pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-[13px] font-bold text-fb-primary">PDFs de contexto</h4>
                  <button
                    type="button"
                    disabled={importingPdf}
                    onClick={() => pdfAttachInputRef.current?.click()}
                    className="fb-btn-secondary px-2.5 py-1.5 text-[12px]"
                  >
                    <Paperclip className="h-3.5 w-3.5" />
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
                  <p className="text-[12px] text-fb-secondary-text">
                    Nenhum PDF anexado. Anexe manuais, fichas técnicas ou Kits de Anúncio.
                  </p>
                ) : (
                  <div className="divide-y divide-fb-divider-subtle rounded-lg border border-fb-divider-subtle bg-fb-surface-alt overflow-hidden">
                    {(selectedProduct.pdfDocuments ?? []).map((doc) => (
                      <div key={doc.id} className="px-3.5 py-2.5 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 min-w-0">
                            <FileText className="h-4 w-4 shrink-0 text-fb-blue" />
                            <div className="min-w-0">
                              <div className="truncate text-[13px] font-semibold text-fb-primary">
                                {doc.fileName}
                              </div>
                              <div className="text-[12px] text-fb-secondary-text tabular-nums">
                                {doc.pageCount} pág. · {doc.extractedText.length} chars
                                {doc.sku ? ` · ${doc.sku}` : ''}
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            title="Remover PDF"
                            aria-label={`Remover PDF ${doc.fileName}`}
                            onClick={() =>
                              updateProduct(selectedProduct.id, (p) => {
                                p.pdfDocuments = (p.pdfDocuments ?? []).filter(
                                  (item) => item.id !== doc.id
                                );
                              })
                            }
                            className="fb-icon-circle-danger h-7 w-7 shrink-0"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>

                        {doc.pendingChecks && doc.pendingChecks.length > 0 && (
                          <p className="rounded-md bg-fb-amber-soft px-2.5 py-1.5 text-[12px] leading-snug text-fb-amber-text">
                            Pendente de conferência: {doc.pendingChecks.join(' · ')}
                          </p>
                        )}

                        <PdfTextPreview text={doc.extractedText} />
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* FAQs */}
              <div className="space-y-2.5 border-t border-fb-divider-subtle pt-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-bold text-fb-primary">FAQ do produto</h4>
                  <button
                    type="button"
                    onClick={() =>
                      updateProduct(selectedProduct.id, (p) => {
                        p.faqs.push({ id: crypto.randomUUID(), question: '', answer: '' });
                      })
                    }
                    className="fb-btn-secondary px-2.5 py-1.5 text-[12px]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar
                  </button>
                </div>

                {selectedProduct.faqs.length === 0 ? (
                  <p className="text-[12px] text-fb-secondary-text">
                    Nenhuma pergunta frequente adicionada.
                  </p>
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
                          className="px-3 py-2 text-[13px] sm:col-span-5"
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
                          className="px-3 py-2 text-[13px] sm:col-span-6"
                        />
                        <button
                          type="button"
                          title="Remover FAQ"
                          aria-label={`Remover FAQ ${idx + 1}`}
                          onClick={() =>
                            updateProduct(selectedProduct.id, (p) => {
                              p.faqs.splice(idx, 1);
                            })
                          }
                          className="fb-icon-circle-danger h-8 w-8 self-center justify-self-center sm:col-span-1"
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
