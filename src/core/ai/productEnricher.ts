import type {
  ProductFAQ,
  ProductItem,
  ProviderConfig,
  SellerProfile,
} from '../../shared/types';
import type { BuiltPrompt } from './promptBuilder';
import { generateStructuredJson } from './provider';

export interface ProductStudyResult {
  title: string;
  matchKeywords: string[];
  description: string;
  faqs: Array<{ question: string; answer: string }>;
  pickupOverride: string;
  deliveryOverride: string;
  pendingItems: string[];
  summary: string;
  usage?: {
    promptTokens?: number;
    completionTokens?: number;
    totalTokens?: number;
  };
}

export const PRODUCT_STUDY_OPENROUTER_SCHEMA = {
  name: 'marketplace_product_study',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    properties: {
      title: { type: 'string' },
      matchKeywords: { type: 'array', items: { type: 'string' } },
      description: { type: 'string' },
      faqs: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          properties: {
            question: { type: 'string' },
            answer: { type: 'string' },
          },
          required: ['question', 'answer'],
        },
      },
      pickupOverride: { type: 'string' },
      deliveryOverride: { type: 'string' },
      pendingItems: { type: 'array', items: { type: 'string' } },
      summary: { type: 'string' },
    },
    required: [
      'title',
      'matchKeywords',
      'description',
      'faqs',
      'pickupOverride',
      'deliveryOverride',
      'pendingItems',
      'summary',
    ],
  },
};

export const PRODUCT_STUDY_GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    matchKeywords: { type: 'ARRAY', items: { type: 'STRING' } },
    description: { type: 'STRING' },
    faqs: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          question: { type: 'STRING' },
          answer: { type: 'STRING' },
        },
        required: ['question', 'answer'],
      },
    },
    pickupOverride: { type: 'STRING' },
    deliveryOverride: { type: 'STRING' },
    pendingItems: { type: 'ARRAY', items: { type: 'STRING' } },
    summary: { type: 'STRING' },
  },
  required: [
    'title',
    'matchKeywords',
    'description',
    'faqs',
    'pendingItems',
    'summary',
  ],
};

function extractBalancedJson(raw: string): string | null {
  const start = raw.indexOf('{');
  if (start === -1) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < raw.length; i++) {
    const ch = raw[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return raw.slice(start, i + 1);
    }
  }
  return null;
}

export function buildProductStudyPrompt(
  product: ProductItem,
  sellerProfile: SellerProfile
): BuiltPrompt {
  const systemPrompt = [
    'Você é um especialista em organização de catálogo para vendedores do Facebook Marketplace no Brasil.',
    'Sua tarefa é estudar os dados brutos de um produto (descrição e/ou PDFs anexados) e devolver uma ficha limpa, precisa e pronta para um assistente de atendimento automático responder compradores com segurança.',
    '',
    'REGRAS INVIOLÁVEIS:',
    '1. NUNCA invente preço, valor mínimo, tempo de uso, nota fiscal, garantia, defeitos ou acessórios que não estejam explicitamente escritos nos dados do produto.',
    '2. Se houver observações pendentes como "[Conferir ...]" ou "[confirmar ...]", NÃO transforme em afirmação nem responda "Sim" no FAQ: mantenha o aviso na descrição e liste claramente em `pendingItems`.',
    '3. Se `listedPrice` ou `minPrice` estiverem vazios, adicione lembrete curto em `pendingItems` (ex.: "Definir preço anunciado", "Definir valor mínimo"). Se a descrição estiver vazia ou muito curta (ex.: anúncio importado só com título), NÃO invente especificações — adicione lembrete em `pendingItems` (ex.: "Completar detalhes do produto (condição, acessórios, medidas)").',
    '4. `title`: título claro e objetivo em PT-BR preservando marca, modelo, cor e variação (ex.: Com/Sem Microfone).',
    '5. `matchKeywords`: 3 a 6 palavras-chave curtas e específicas que identifiquem SOMENTE este produto e variação. PROIBIDO incluir marcas concorrentes (ex.: Logitech, Samsung, AOC, Dell, Moondrop) ou termos genéricos soltos (ex.: "mouse gamer", "fone com fio", "setup gamer").',
    '6. `description`: ficha técnica/comercial limpa e factual em PT-BR (condição, especificações principais, itens inclusos, defeitos se houver). Remova frases de marketing ("chama no chat", "respondo rápido"), emojis e cópias repetidas de OLX/Instagram/WhatsApp. Dentro do JSON, escape quebras de linha como \\n e evite aspas duplas literais (escreva "pol." em vez de ").',
    '7. `faqs`: crie de 4 a 6 perguntas frequentes reais que compradores do Marketplace fariam sobre ESTE produto, com respostas curtas (1 a 2 frases) e 100% factuais com base apenas no texto fornecido.',
    '8. `pickupOverride` e `deliveryOverride`: deixe string vazia "" a menos que o produto tenha uma regra de retirada/entrega explicitamente diferente do Perfil Global (ex.: "Somente retirada — item pesado").',
    '9. `summary`: resumo em 1 frase curta em PT-BR do que você organizou.',
    '10. Responda EXCLUSIVAMENTE com um objeto JSON válido seguindo o schema.',
  ].join('\n');

  const descNorm = product.description.replace(/\s+/g, ' ').trim();
  const extraPdfs = (product.pdfDocuments ?? []).filter((doc) => {
    const norm = doc.extractedText.replace(/\s+/g, ' ').trim();
    return norm.length > 0 && norm !== descNorm;
  });

  const userParts: string[] = [
    '=== PERFIL GLOBAL DO VENDEDOR (apenas referência) ===',
    `Local: ${sellerProfile.cityAndNeighborhood || 'não informado'}`,
    `Retirada padrão: ${sellerProfile.pickupRules || 'não informada'}`,
    `Entrega padrão: ${sellerProfile.deliveryRules || 'não informada'}`,
    '',
    '=== DADOS ATUAIS DO PRODUTO ===',
    `Título atual: ${product.title || '(vazio)'}`,
    `Status: ${product.status}`,
    ...(product.listingCondition ? [`Condição no anúncio: ${product.listingCondition}`] : []),
    `Preço anunciado: ${product.listedPrice !== undefined ? `R$ ${product.listedPrice}` : 'NÃO DEFINIDO'}`,
    `Valor mínimo: ${product.minPrice !== undefined ? `R$ ${product.minPrice}` : 'NÃO DEFINIDO'}`,
    `SKU/Marca em PDFs: ${(product.pdfDocuments ?? [])
      .map((d) => [d.brand, d.sku].filter(Boolean).join(' / '))
      .filter(Boolean)
      .join(' | ') || 'não informado'}`,
    '',
    'Descrição atual:',
    product.description.trim() || '(vazia)',
  ];

  if (product.faqs.length > 0) {
    userParts.push('', 'FAQs já existentes (preserve fatos úteis e evite duplicar):');
    for (const faq of product.faqs) {
      if (faq.question.trim() || faq.answer.trim()) {
        userParts.push(`- P: ${faq.question} | R: ${faq.answer}`);
      }
    }
  }

  if (extraPdfs.length > 0) {
    userParts.push('', '=== DOCUMENTOS PDF ANEXADOS ===');
    let budget = 7500;
    for (const doc of extraPdfs) {
      if (budget <= 200) break;
      const snippet = doc.extractedText.slice(0, budget);
      budget -= snippet.length;
      userParts.push(`[${doc.fileName}]`, snippet, '');
    }
  }

  userParts.push(
    'Estude todo o material acima e retorne apenas o JSON com o produto organizado para atendimento automático.'
  );

  return {
    systemPrompt,
    userPrompt: userParts.join('\n'),
  };
}

function unescapeJsonFragment(raw: string): string {
  return raw
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\"/g, '"')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Remove blocos <think>...</think>, escapa quebras de linha/tabs crus dentro de strings JSON
 * e remove vírgulas extras antes de } ou ].
 */
function sanitizeJsonText(raw: string): string {
  const noThink = raw.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

  // Escapa caracteres de controle reais (\n, \r, \t) que o modelo colocou dentro de strings JSON
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < noThink.length; i++) {
    const ch = noThink[i];
    if (inString) {
      if (escaped) {
        escaped = false;
        out += ch;
        continue;
      }
      if (ch === '\\') {
        escaped = true;
        out += ch;
        continue;
      }
      if (ch === '"') {
        inString = false;
        out += ch;
        continue;
      }
      if (ch === '\n') {
        out += '\\n';
        continue;
      }
      if (ch === '\r') {
        continue;
      }
      if (ch === '\t') {
        out += '\\t';
        continue;
      }
      out += ch;
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }

  return out.replace(/,\s*([}\]])/g, '$1').trim();
}

/**
 * Recupera campos de um JSON truncado ou com aspas internas não escapadas (ex.: `24"`).
 */
function tryRecoverTruncatedStudyJson(candidate: string): Record<string, unknown> | null {
  if (!candidate.includes('{')) return null;

  const titleMatch =
    candidate.match(/"title"\s*:\s*"([\s\S]*?)"\s*,\s*"(?:matchKeywords|description|faqs)"/) ??
    candidate.match(/"title"\s*:\s*"((?:[^"\\]|\\.)*)"/);
  const descMatch =
    candidate.match(
      /"description"\s*:\s*"([\s\S]*?)"\s*,\s*"(?:faqs|pickupOverride|deliveryOverride|pendingItems|summary)"/
    ) ?? candidate.match(/"description"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/);
  const summaryMatch =
    candidate.match(/"summary"\s*:\s*"([\s\S]*?)"\s*}/) ??
    candidate.match(/"summary"\s*:\s*"((?:[^"\\]|\\.)*)(?:"|$)/);

  const kwArrayMatch = candidate.match(/"matchKeywords"\s*:\s*\[([^\]]*)\]/);
  const matchKeywords = kwArrayMatch
    ? Array.from(kwArrayMatch[1].matchAll(/"((?:[^"\\]|\\.)+)"/g)).map((m) =>
        unescapeJsonFragment(m[1])
      )
    : [];

  const faqs: Array<{ question: string; answer: string }> = [];
  const faqMatches = candidate.matchAll(
    /"question"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,\s*"answer"\s*:\s*"((?:[^"\\]|\\.)*)"/g
  );
  for (const m of faqMatches) {
    faqs.push({
      question: unescapeJsonFragment(m[1]),
      answer: unescapeJsonFragment(m[2]),
    });
  }

  const pendingArrayMatch = candidate.match(/"pendingItems"\s*:\s*\[([^\]]*)\]/);
  const pendingItems = pendingArrayMatch
    ? Array.from(pendingArrayMatch[1].matchAll(/"((?:[^"\\]|\\.)+)"/g)).map((m) =>
        unescapeJsonFragment(m[1])
      )
    : [];

  if (!descMatch && faqs.length === 0) return null;

  return {
    title: titleMatch ? unescapeJsonFragment(titleMatch[1]) : undefined,
    matchKeywords,
    description: descMatch ? unescapeJsonFragment(descMatch[1]) : '',
    faqs,
    pickupOverride: '',
    deliveryOverride: '',
    pendingItems,
    summary: summaryMatch
      ? unescapeJsonFragment(summaryMatch[1])
      : `Ficha recuperada com ${faqs.length} FAQ${faqs.length === 1 ? '' : 's'}.`,
  };
}

export function parseProductStudyJson(rawText: string, fallbackTitle: string): ProductStudyResult {
  const noThink = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const fencedRaw = noThink.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const rawCandidate = (fencedRaw ? fencedRaw[1] : noThink).trim();
  const candidate = sanitizeJsonText(rawCandidate);

  let parsed: unknown = null;
  try {
    parsed = JSON.parse(candidate);
  } catch {
    const balanced = extractBalancedJson(candidate);
    if (balanced) {
      try {
        parsed = JSON.parse(sanitizeJsonText(balanced));
      } catch {
        parsed = tryRecoverTruncatedStudyJson(rawCandidate);
      }
    } else {
      parsed = tryRecoverTruncatedStudyJson(rawCandidate);
    }

    if (!parsed) {
      const preview = candidate.replace(/\s+/g, ' ').slice(0, 140);
      throw new Error(
        `A IA não retornou JSON válido ao estudar o produto${preview ? ` (recebido: "${preview}")` : ' (resposta vazia)'}.`
      );
    }
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('Resposta da IA ao estudar o produto veio em formato inválido.');
  }

  const obj = parsed as Record<string, unknown>;

  const title =
    typeof obj.title === 'string' && obj.title.trim().length >= 3
      ? obj.title.trim().slice(0, 140)
      : fallbackTitle;

  const seenKw = new Set<string>();
  const matchKeywords = Array.isArray(obj.matchKeywords)
    ? obj.matchKeywords
        .filter((v): v is string => typeof v === 'string')
        .map((s) => s.trim())
        .filter((s) => {
          const key = s.toLowerCase();
          if (s.length < 2 || s.length > 90 || seenKw.has(key)) return false;
          seenKw.add(key);
          return true;
        })
        .slice(0, 8)
    : [];

  const description =
    typeof obj.description === 'string' && obj.description.trim().length > 0
      ? obj.description.trim().slice(0, 4500)
      : '';

  const seenFaq = new Set<string>();
  const faqs = Array.isArray(obj.faqs)
    ? obj.faqs
        .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
        .map((f) => ({
          question: typeof f.question === 'string' ? f.question.trim().slice(0, 180) : '',
          answer: typeof f.answer === 'string' ? f.answer.trim().slice(0, 420) : '',
        }))
        .filter((f) => {
          if (!f.question || !f.answer) return false;
          const k = f.question.toLowerCase();
          if (seenFaq.has(k)) return false;
          seenFaq.add(k);
          return true;
        })
        .slice(0, 8)
    : [];

  const pickupOverride =
    typeof obj.pickupOverride === 'string' ? obj.pickupOverride.trim().slice(0, 260) : '';
  const deliveryOverride =
    typeof obj.deliveryOverride === 'string' ? obj.deliveryOverride.trim().slice(0, 260) : '';

  const pendingItems = Array.isArray(obj.pendingItems)
    ? Array.from(
        new Set(
          obj.pendingItems
            .filter((v): v is string => typeof v === 'string')
            .map((s) => s.trim())
            .filter((s) => s.length >= 2)
        )
      ).slice(0, 10)
    : [];

  const summary =
    typeof obj.summary === 'string' && obj.summary.trim().length > 0
      ? obj.summary.trim().slice(0, 220)
      : `Ficha organizada com ${faqs.length} FAQ${faqs.length === 1 ? '' : 's'} e ${matchKeywords.length} palavras-chave.`;

  return {
    title,
    matchKeywords,
    description,
    faqs,
    pickupOverride,
    deliveryOverride,
    pendingItems,
    summary,
  };
}

/**
 * Aplica o estudo da IA em um produto preservando preço, valor mínimo, status, link e PDFs anexados.
 */
export function applyStudyResultToProduct(
  product: ProductItem,
  result: ProductStudyResult,
  modelName: string
): ProductItem {
  const mappedFaqs: ProductFAQ[] =
    result.faqs.length > 0
      ? result.faqs.map((f) => ({
          id: crypto.randomUUID(),
          question: f.question,
          answer: f.answer,
        }))
      : product.faqs;

  return {
    ...product,
    title: result.title || product.title,
    matchKeywords: result.matchKeywords.length > 0 ? result.matchKeywords : product.matchKeywords,
    description: result.description || product.description,
    faqs: mappedFaqs,
    pickupOverride: result.pickupOverride || product.pickupOverride,
    deliveryOverride: result.deliveryOverride || product.deliveryOverride,
    aiPendingItems: result.pendingItems,
    lastStudiedAt: Date.now(),
    lastStudiedModel: modelName,
    updatedAt: Date.now(),
  };
}

export async function studyProductWithAI(
  providerConfig: ProviderConfig,
  product: ProductItem,
  sellerProfile: SellerProfile,
  fetchImpl: typeof fetch = fetch
): Promise<ProductStudyResult> {
  const prompt = buildProductStudyPrompt(product, sellerProfile);
  const callModel = (activePrompt: BuiltPrompt, maxTokens: number) =>
    generateStructuredJson(
      providerConfig,
      activePrompt,
      {
        openRouterSchema: PRODUCT_STUDY_OPENROUTER_SCHEMA,
        geminiSchema: PRODUCT_STUDY_GEMINI_SCHEMA,
        maxTokens,
        temperature: 0.15,
      },
      fetchImpl
    );

  const first = await callModel(prompt, 3000);
  try {
    const parsed = parseProductStudyJson(first.text, product.title);
    parsed.usage = first.usage;
    return parsed;
  } catch {
    // Retry automático com instrução ainda mais enxuta e JSON direto sem explicações
    const retryPrompt: BuiltPrompt = {
      systemPrompt: `${prompt.systemPrompt}\n\nATENÇÃO CRÍTICA: Sua resposta anterior não pôde ser lida como JSON válido. Responda AGORA exclusivamente com um único objeto JSON válido começando com { e terminando com }, mantendo descrição concisa (máx. 1200 caracteres) e 4 a 5 FAQs curtas, sem <think>, sem markdown e sem texto fora do JSON.`,
      userPrompt: prompt.userPrompt,
    };
    const second = await callModel(retryPrompt, 3500);
    const parsed = parseProductStudyJson(second.text, product.title);
    parsed.usage = {
      promptTokens: (first.usage?.promptTokens ?? 0) + (second.usage?.promptTokens ?? 0) || undefined,
      completionTokens:
        (first.usage?.completionTokens ?? 0) + (second.usage?.completionTokens ?? 0) || undefined,
      totalTokens: (first.usage?.totalTokens ?? 0) + (second.usage?.totalTokens ?? 0) || undefined,
    };
    return parsed;
  }
}
