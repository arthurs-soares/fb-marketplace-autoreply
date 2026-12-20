import { describe, expect, it } from 'vitest';
import {
  buildRawListingDescription,
  computeListingContentHash,
  extractListingsFromRelayJson,
  mergeListingIntoProducts,
  normalizeListingStatus,
  parseMarketplaceItemHtml,
  parseMarketplacePrice,
  type RawSellerListingDetail,
} from '../core/marketplaceListingParser';
import type { ProductItem } from '../shared/types';

function makeDetail(overrides: Partial<RawSellerListingDetail> = {}): RawSellerListingDetail {
  return {
    listingId: '987654321012',
    listingUrl: 'https://www.facebook.com/marketplace/item/987654321012/',
    title: 'Mouse Gamer Attack Shark X8 Plus Preto',
    priceText: 'R$ 230',
    listedPrice: 230,
    status: 'available',
    description: 'Mouse sem fio tri-mode, novo na caixa com cabo USB-C e receptor.',
    condition: 'Novo',
    attributes: [{ label: 'Marca', value: 'Attack Shark' }],
    ...overrides,
  };
}

describe('marketplaceListingParser', () => {
  it('converte preços BRL, gratuitos e formatos de API corretamente', () => {
    expect(parseMarketplacePrice('R$ 230')).toBe(230);
    expect(parseMarketplacePrice('R$180 R$239')).toBe(180);
    expect(parseMarketplacePrice('R$800 R$1.000')).toBe(800);
    expect(parseMarketplacePrice('R$ 1.250')).toBe(1250);
    expect(parseMarketplacePrice('R$ 1.250,90')).toBe(1250.9);
    expect(parseMarketplacePrice('Gratuito')).toBe(0);
    expect(parseMarketplacePrice('Free')).toBe(0);
    expect(parseMarketplacePrice('249.50', true)).toBe(249.5);
    expect(parseMarketplacePrice('', false)).toBeUndefined();
    expect(parseMarketplacePrice('A combinar', false)).toBeUndefined();
  });

  it('normaliza status e flags de rascunho em PT-BR e EN', () => {
    expect(normalizeListingStatus({ isSold: true })).toEqual({
      status: 'sold',
      isDraft: false,
      isRejected: false,
    });
    expect(normalizeListingStatus({ isPending: true })).toEqual({
      status: 'reserved',
      isDraft: false,
      isRejected: false,
    });
    expect(normalizeListingStatus({ isDraft: true })).toEqual({
      status: 'available',
      isDraft: true,
      isRejected: false,
    });
    expect(normalizeListingStatus({ statusText: 'Vendido' })).toEqual({
      status: 'sold',
      isDraft: false,
      isRejected: false,
    });
    expect(normalizeListingStatus({ statusText: 'Pendente' })).toEqual({
      status: 'reserved',
      isDraft: false,
      isRejected: false,
    });
    expect(normalizeListingStatus({ statusText: 'Rascunho' })).toEqual({
      status: 'available',
      isDraft: true,
      isRejected: false,
    });
    expect(normalizeListingStatus({ statusText: 'Ativo' })).toEqual({
      status: 'available',
      isDraft: false,
      isRejected: false,
    });
    expect(
      normalizeListingStatus({
        statusText: 'Rejeitamos esse classificado por violar nossas regras. Veja as opções.',
      })
    ).toEqual({
      status: 'available',
      isDraft: false,
      isRejected: true,
    });
    expect(normalizeListingStatus({ isRejected: true })).toEqual({
      status: 'available',
      isDraft: false,
      isRejected: true,
    });
  });

  it('extrai descrição completa, preço, condição e atributos de HTML Relay SSR', () => {
    const html = `
      <!doctype html>
      <html>
        <head>
          <meta property="og:title" content="Teclado Mecânico Ajazz AK820 | Facebook" />
          <meta property="og:description" content="Resumo curto..." />
        </head>
        <body>
          <script type="application/json">
            {
              "require": [
                [
                  "ScheduledServerJS",
                  "handle",
                  null,
                  [
                    {
                      "listing": {
                        "__typename": "MarketplaceListing",
                        "id": "112233445566",
                        "marketplace_listing_title": "Teclado Mecânico Ajazz AK820 Pro",
                        "listing_price": {
                          "amount": "320.00",
                          "formatted_amount": "R$ 320"
                        },
                        "redacted_description": {
                          "text": "Teclado 75% com switches lineares e tela TFT.\\nAcompanha cabo USB-C."
                        },
                        "condition": "used_like_new",
                        "is_sold": false,
                        "is_pending": true,
                        "attribute_data": [
                          { "attribute_name": "Marca", "value": "Ajazz" },
                          { "attribute_name": "Layout", "value": "75%" }
                        ]
                      }
                    }
                  ]
                ]
              ]
            }
          </script>
        </body>
      </html>
    `;

    const parsed = parseMarketplaceItemHtml(html, '112233445566');
    expect(parsed).not.toBeNull();
    expect(parsed!.title).toBe('Teclado Mecânico Ajazz AK820 Pro');
    expect(parsed!.listedPrice).toBe(320);
    expect(parsed!.status).toBe('reserved');
    expect(parsed!.condition).toBe('Usado - estado de novo');
    expect(parsed!.hasRelayData).toBe(true);
    expect(parsed!.description).toContain('Teclado 75% com switches lineares');
    expect(parsed!.attributes).toEqual([
      { label: 'Marca', value: 'Ajazz' },
      { label: 'Layout', value: '75%' },
    ]);

    const builtDesc = buildRawListingDescription(parsed!);
    expect(builtDesc).toContain('Condição: Usado - estado de novo');
    expect(builtDesc).toContain('Marca: Ajazz');
    expect(builtDesc).toContain('Acompanha cabo USB-C.');
  });

  it('usa fallback og:title / og:description e retorna null quando HTML não tem anúncio', () => {
    const ogOnlyHtml = `
      <html><head>
        <meta property="og:title" content="Monitor LG 24 Pol - R$ 450 | Facebook" />
        <meta property="og:description" content="Monitor Full HD IPS em perfeito estado." />
      </head><body></body></html>
    `;
    const parsedOg = parseMarketplaceItemHtml(ogOnlyHtml, '5566778899');
    expect(parsedOg).not.toBeNull();
    expect(parsedOg!.hasRelayData).toBeUndefined();
    expect(parsedOg!.description).toBe('Monitor Full HD IPS em perfeito estado.');

    expect(parseMarketplaceItemHtml('<html><body><div>Login</div></body></html>', '5566778899')).toBeNull();
  });

  it('não sofre backtracking em HTML grande do Facebook logado sem og:title/og:description', () => {
    const hugeJsonPayload = JSON.stringify({
      entries: Array.from({ length: 4000 }, (_, i) => ({
        key: `item_${i}`,
        label: `valor com "aspas" ${i}`,
      })),
    });
    const largeLoggedInHtml = [
      '<!doctype html><html><head>',
      '<meta name="referrer" content="origin-when-crossorigin" id="meta_referrer" />',
      '<meta name="theme-color" content="#FFFFFF" />',
      '<meta name="color-scheme" content="dark" />',
      '</head><body>',
      `<script type="application/json">${hugeJsonPayload}</script>`,
      `<script type="application/json">${hugeJsonPayload}</script>`,
      '</body></html>',
    ].join('\n');

    const started = performance.now();
    const res = parseMarketplaceItemHtml(largeLoggedInHtml, '999888777666');
    const elapsedMs = performance.now() - started;

    expect(res).toBeNull();
    expect(elapsedMs).toBeLessThan(250);
  });

  it('extractListingsFromRelayJson agrega dados de nós repetidos sem perder descrição', () => {
    const items = extractListingsFromRelayJson({
      nodes: [
        {
          id: '445566778899',
          marketplace_listing_title: 'Fone KZ EDX Pro',
          listing_price: { formatted_amount: 'R$ 75' },
          is_sold: false,
        },
        {
          id: '445566778899',
          marketplace_listing_title: 'Fone KZ EDX Pro',
          redacted_description: { text: 'Fone intra-auricular com cabo destacável.' },
        },
      ],
    });
    expect(items).toHaveLength(1);
    expect(items[0].listedPrice).toBe(75);
    expect(items[0].description).toBe('Fone intra-auricular com cabo destacável.');
  });

  it('mergeListingIntoProducts cria novo produto e detecta alterações reais vs re-sync idêntico', () => {
    const detail = makeDetail();
    const first = mergeListingIntoProducts([], detail, 1000);
    expect(first.outcome).toBe('created');
    expect(first.shouldStudyWithAI).toBe(true);
    expect(first.products).toHaveLength(1);

    const created = first.products[0];
    expect(created.listingUrlOrId).toBe('https://www.facebook.com/marketplace/item/987654321012/');
    expect(created.listedPrice).toBe(230);
    expect(created.status).toBe('available');
    expect(created.listingCondition).toBe('Novo');
    expect(created.matchKeywords.length).toBeGreaterThan(0);
    expect(created.syncedListingHash).toBe(computeListingContentHash(detail));

    // Simula vendedor preenchendo valor mínimo e editando FAQ manualmente
    const withSellerEdits: ProductItem = {
      ...created,
      minPrice: 200,
      minPricePolicy: 'counter_offer',
      faqs: [{ id: 'faq_1', question: 'Tem nota?', answer: 'Não possui.' }],
    };

    // 1. Re-sync sem nenhuma mudança -> unchanged, preserva tudo, sem IA
    const same = mergeListingIntoProducts([withSellerEdits], detail, 2000);
    expect(same.outcome).toBe('unchanged');
    expect(same.shouldStudyWithAI).toBe(false);
    expect(same.products[0].minPrice).toBe(200);
    expect(same.products[0].faqs).toHaveLength(1);

    // 2. Re-sync apenas mudando preço/status -> atualiza preço/status, preserva minPrice/FAQs, sem re-estudar IA
    const priceChanged = mergeListingIntoProducts(
      [withSellerEdits],
      makeDetail({ listedPrice: 215, status: 'reserved' }),
      3000
    );
    expect(priceChanged.outcome).toBe('updated');
    expect(priceChanged.shouldStudyWithAI).toBe(false);
    expect(priceChanged.products[0].listedPrice).toBe(215);
    expect(priceChanged.products[0].status).toBe('reserved');
    expect(priceChanged.products[0].minPrice).toBe(200);
    expect(priceChanged.products[0].faqs).toHaveLength(1);

    // 3. Re-sync com alteração na descrição -> atualiza descrição/hash e agenda re-estudo com IA, preservando minPrice
    const descChanged = mergeListingIntoProducts(
      [priceChanged.products[0]],
      makeDetail({
        listedPrice: 215,
        status: 'reserved',
        description: 'Mouse sem fio tri-mode, agora acompanha grips extras.',
      }),
      4000
    );
    expect(descChanged.outcome).toBe('updated');
    expect(descChanged.shouldStudyWithAI).toBe(true);
    expect(descChanged.products[0].description).toContain('grips extras');
    expect(descChanged.products[0].minPrice).toBe(200);
    expect(descChanged.products[0].minPricePolicy).toBe('counter_offer');
  });

  it('vincula produto pré-existente importado via PDF por título normalizado preservando PDFs', () => {
    const existingPdfProduct: ProductItem = {
      id: 'pdf_prod_1',
      title: 'Mouse Gamer Attack Shark X8 Plus Preto',
      listingUrlOrId: '',
      matchKeywords: ['attack shark x8 plus'],
      status: 'available',
      listedPrice: undefined,
      minPrice: 210,
      minPricePolicy: 'never_reveal_auto',
      description: 'Ficha completa vinda do PDF com sensor PAW3395PRO.',
      pickupOverride: '',
      deliveryOverride: '',
      faqs: [{ id: 'f1', question: 'Qual o sensor?', answer: 'PAW3395PRO' }],
      pdfDocuments: [
        {
          id: 'doc_1',
          fileName: 'Kit_Attack_Shark.pdf',
          pageCount: 1,
          extractedText: 'Sensor PAW3395PRO',
          importedAt: 100,
        },
      ],
      lastStudiedAt: 200,
      updatedAt: 200,
    };

    const merged = mergeListingIntoProducts([existingPdfProduct], makeDetail(), 5000);
    expect(merged.outcome).toBe('updated');
    expect(merged.productId).toBe('pdf_prod_1');
    expect(merged.shouldStudyWithAI).toBe(false);
    expect(merged.products[0].listingUrlOrId).toBe(
      'https://www.facebook.com/marketplace/item/987654321012/'
    );
    expect(merged.products[0].listedPrice).toBe(230);
    expect(merged.products[0].minPrice).toBe(210);
    expect(merged.products[0].pdfDocuments).toHaveLength(1);
    expect(merged.products[0].description).toContain('Ficha completa vinda do PDF');
  });
});
