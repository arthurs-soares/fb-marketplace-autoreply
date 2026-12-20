import { describe, expect, it, vi } from 'vitest';
import {
  applyStudyResultToProduct,
  buildProductStudyPrompt,
  parseProductStudyJson,
  studyProductWithAI,
} from '../core/ai/productEnricher';
import { DEFAULT_PROVIDER_CONFIG, DEFAULT_SELLER_PROFILE } from '../shared/defaults';
import type { ProductItem } from '../shared/types';

const sampleProduct: ProductItem = {
  id: 'prod_1',
  title: 'Mouse Attack Shark X8 Plus',
  listingUrlOrId: 'https://www.facebook.com/marketplace/item/1234567890/',
  matchKeywords: ['attack shark'],
  status: 'available',
  listedPrice: 280,
  minPrice: 250,
  minPricePolicy: 'never_reveal_auto',
  description: 'Mouse Attack Shark X8 Plus Preto. [Conferir cabo USB-C e receptor].',
  pickupOverride: '',
  deliveryOverride: '',
  faqs: [],
  pdfDocuments: [
    {
      id: 'pdf_1',
      fileName: 'Kit_Anuncio_Mouse_Attack_Shark_X8_Plus_Preto.pdf',
      pageCount: 1,
      extractedText: 'Sensor PixArt PAW3395PRO até 40.000 DPI. Bateria 500 mAh. Tri-Mode.',
      sku: 'ATTACKSHARK-X8PLUS-PRETO',
      brand: 'Attack Shark',
      pendingChecks: ['[Conferir cabo USB-C e receptor]'],
      importedAt: 1,
    },
  ],
  updatedAt: 1,
};

describe('productEnricher', () => {
  it('monta prompt com PDF extra e regras de anti-alucinação / [Conferir ...]', () => {
    const prompt = buildProductStudyPrompt(sampleProduct, DEFAULT_SELLER_PROFILE);
    expect(prompt.systemPrompt).toContain('[Conferir ...]');
    expect(prompt.systemPrompt).toContain('PROIBIDO incluir marcas concorrentes');
    expect(prompt.userPrompt).toContain('DOCUMENTOS PDF ANEXADOS');
    expect(prompt.userPrompt).toContain('PAW3395PRO');
    expect(prompt.userPrompt).toContain('ATTACKSHARK-X8PLUS-PRETO');
  });

  it('inclui condição do anúncio no prompt e instrução para não inventar specs quando descrição é curta', () => {
    const importedShort: ProductItem = {
      ...sampleProduct,
      listingCondition: 'Usado - estado de novo',
      description: 'Condição: Usado - estado de novo',
      pdfDocuments: [],
    };
    const prompt = buildProductStudyPrompt(importedShort, DEFAULT_SELLER_PROFILE);
    expect(prompt.systemPrompt).toContain('NÃO invente especificações');
    expect(prompt.userPrompt).toContain('Condição no anúncio: Usado - estado de novo');
  });

  it('parseia JSON estruturado, remove FAQs duplicadas e preserva preço/status ao aplicar', () => {
    const raw = `
\`\`\`json
{
  "title": "Mouse Gamer Attack Shark X8 Plus Preto Tri-Mode",
  "matchKeywords": ["attack shark x8 plus", "x8 plus preto", "ATTACK SHARK X8 PLUS"],
  "description": "Mouse sem fio ultraleve (~55 g), sensor PAW3395PRO.",
  "faqs": [
    { "question": "Qual o sensor?", "answer": "PixArt PAW3395PRO de até 40.000 DPI." },
    { "question": "qual o sensor?", "answer": "Duplicada" },
    { "question": "Como conecta?", "answer": "Tri-Mode: 2.4 GHz, Bluetooth e USB-C." }
  ],
  "pickupOverride": "",
  "deliveryOverride": "",
  "pendingItems": ["Confirmar cabo USB-C e receptor na caixa", "Confirmar cabo USB-C e receptor na caixa"],
  "summary": "Ficha limpa com 2 FAQs e 2 palavras-chave."
}
\`\`\`
`;

    const parsed = parseProductStudyJson(raw, sampleProduct.title);
    expect(parsed.matchKeywords).toEqual(['attack shark x8 plus', 'x8 plus preto']);
    expect(parsed.faqs).toHaveLength(2);
    expect(parsed.pendingItems).toEqual(['Confirmar cabo USB-C e receptor na caixa']);

    const merged = applyStudyResultToProduct(sampleProduct, parsed, 'gemini-2.5-flash');
    // Preserva campos sensíveis do vendedor
    expect(merged.listedPrice).toBe(280);
    expect(merged.minPrice).toBe(250);
    expect(merged.minPricePolicy).toBe('never_reveal_auto');
    expect(merged.status).toBe('available');
    expect(merged.listingUrlOrId).toBe(sampleProduct.listingUrlOrId);
    expect(merged.pdfDocuments).toHaveLength(1);
    // Atualiza ficha organizada
    expect(merged.title).toBe('Mouse Gamer Attack Shark X8 Plus Preto Tri-Mode');
    expect(merged.faqs).toHaveLength(2);
    expect(merged.lastStudiedModel).toBe('gemini-2.5-flash');
    expect(merged.aiPendingItems).toEqual(['Confirmar cabo USB-C e receptor na caixa']);
  });

  it('executa studyProductWithAI via Gemini API enviando schema e maxOutputTokens 1400', async () => {
    const mockFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      title: 'Mouse Attack Shark X8 Plus Preto',
                      matchKeywords: ['attack shark x8 plus', 'x8 plus'],
                      description: 'Sensor PAW3395PRO, bateria 500 mAh, Tri-Mode.',
                      faqs: [
                        { question: 'Qual o sensor?', answer: 'PixArt PAW3395PRO.' },
                      ],
                      pickupOverride: '',
                      deliveryOverride: '',
                      pendingItems: ['Conferir cabo USB-C'],
                      summary: 'Organizado com sucesso.',
                    }),
                  },
                ],
              },
            },
          ],
          usageMetadata: { promptTokenCount: 250, candidatesTokenCount: 90, totalTokenCount: 340 },
        }),
        { status: 200 }
      )
    );

    const cfg = structuredClone(DEFAULT_PROVIDER_CONFIG);
    cfg.activeProvider = 'gemini';
    cfg.gemini.authMethod = 'api_key';
    cfg.gemini.apiKey = 'AIzaTest';
    cfg.gemini.selectedModel = 'gemini-2.5-flash';

    const result = await studyProductWithAI(
      cfg,
      sampleProduct,
      DEFAULT_SELLER_PROFILE,
      mockFetch as unknown as typeof fetch
    );

    expect(result.usage?.totalTokens).toBe(340);
    expect(result.faqs).toHaveLength(1);
    const body = JSON.parse(String(mockFetch.mock.calls[0][1]?.body ?? '{}'));
    expect(body.generationConfig?.maxOutputTokens).toBe(3000);
    expect(body.generationConfig?.responseSchema?.properties?.faqs).toBeTruthy();
  });

  it('remove <think>...</think>, corrige vírgula sobrando e recupera JSON truncado de DeepSeek', () => {
    const withThink =
      '<think>analisando o pdf...</think>\n{"title":"Attack Shark X8","matchKeywords":["attack shark x8",],"description":"Mouse 55g.","faqs":[{"question":"Tem fio?","answer":"Tri-Mode.",},],"pickupOverride":"","deliveryOverride":"","pendingItems":["Definir preço"],"summary":"ok",}';
    const parsedThink = parseProductStudyJson(withThink, 'Fallback');
    expect(parsedThink.title).toBe('Attack Shark X8');
    expect(parsedThink.matchKeywords).toEqual(['attack shark x8']);
    expect(parsedThink.faqs).toHaveLength(1);

    // Quebra de linha literal e aspas de polegadas (24") dentro de description
    const withRawNewlineAndInches = `{
      "title": "Monitor LG 24" Full HD",
      "matchKeywords": ["lg 24ms500-b"],
      "description": "Tela de 24" IPS
Taxa 100Hz",
      "faqs": [{"question": "Qual o tamanho?", "answer": "24 polegadas."}],
      "pendingItems": ["Definir preço"],
      "summary": "Ficha recuperada."
    }`;
    const parsedInches = parseProductStudyJson(withRawNewlineAndInches, 'Fallback');
    expect(parsedInches.title).toBe('Monitor LG 24" Full HD');
    expect(parsedInches.description).toContain('24" IPS');
    expect(parsedInches.faqs).toHaveLength(1);

    const truncated =
      '{"title":"Attack Shark X8 Plus","matchKeywords":["attack shark x8 plus"],"description":"Sensor PAW3395PRO.","faqs":[{"question":"Qual sensor?","answer":"PAW3395PRO."}],"pendingItems":["Definir preço"],"summary":"Ficha parcial';
    const parsedTrunc = parseProductStudyJson(truncated, 'Fallback');
    expect(parsedTrunc.title).toBe('Attack Shark X8 Plus');
    expect(parsedTrunc.description).toBe('Sensor PAW3395PRO.');
    expect(parsedTrunc.faqs).toHaveLength(1);
    expect(parsedTrunc.pendingItems).toEqual(['Definir preço']);
  });

  it('faz retry automático quando 1ª chamada OpenRouter DeepSeek volta fora do JSON e envia reasoning: none', async () => {
    const mockFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Claro, aqui vai o resumo do mouse...' } }],
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    title: 'Mouse Attack Shark X8 Plus Preto',
                    matchKeywords: ['attack shark x8 plus'],
                    description: 'Sensor PAW3395PRO.',
                    faqs: [{ question: 'Qual o DPI?', answer: 'Até 40.000 DPI.' }],
                    pickupOverride: '',
                    deliveryOverride: '',
                    pendingItems: ['Definir preço anunciado'],
                    summary: 'Organizado no retry.',
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 400, completion_tokens: 120, total_tokens: 520 },
          }),
          { status: 200 }
        )
      );

    const cfg = structuredClone(DEFAULT_PROVIDER_CONFIG);
    cfg.activeProvider = 'openrouter';
    cfg.openrouter.apiKey = 'sk-or-test';
    cfg.openrouter.authMethod = 'api_key';
    cfg.openrouter.selectedModel = 'deepseek/deepseek-v4-flash-0731';

    const result = await studyProductWithAI(
      cfg,
      sampleProduct,
      DEFAULT_SELLER_PROFILE,
      mockFetch as unknown as typeof fetch
    );

    expect(mockFetch).toHaveBeenCalledTimes(2);
    const firstBody = JSON.parse(String(mockFetch.mock.calls[0][1]?.body ?? '{}'));
    expect(firstBody.reasoning).toEqual({ effort: 'none', exclude: true });
    expect(firstBody.max_tokens).toBe(3000);
    expect(result.summary).toBe('Organizado no retry.');
    expect(result.usage?.totalTokens).toBe(520);
  });
});
