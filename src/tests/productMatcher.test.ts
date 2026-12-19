import { describe, expect, it } from 'vitest';
import { extractListingId, matchProduct } from '../core/productMatcher';
import type { ProductItem } from '../shared/types';

const sampleProducts: ProductItem[] = [
  {
    id: 'p1',
    title: 'iPhone 13 128GB Azul',
    listingUrlOrId: 'https://www.facebook.com/marketplace/item/123456789012345/',
    matchKeywords: ['iphone 13', '128gb azul'],
    status: 'available',
    listedPrice: 2300,
    minPrice: 2100,
    minPricePolicy: 'never_reveal_auto',
    description: 'Bateria 88%, sem marcas.',
    pickupOverride: '',
    deliveryOverride: '',
    faqs: [],
    updatedAt: 1,
  },
  {
    id: 'p2',
    title: 'Sofá Retrátil 3 Lugares Cinza',
    listingUrlOrId: '',
    matchKeywords: ['sofá retrátil', 'sofa cinza'],
    status: 'available',
    listedPrice: 950,
    minPrice: 800,
    minPricePolicy: 'counter_offer',
    description: '2,10m de largura.',
    pickupOverride: 'Somente retirada no local',
    deliveryOverride: '',
    faqs: [],
    updatedAt: 1,
  },
];

describe('productMatcher', () => {
  it('extrai listingId de URL do Marketplace ou número puro', () => {
    expect(extractListingId('https://www.facebook.com/marketplace/item/987654321098/')).toBe(
      '987654321098'
    );
    expect(extractListingId('987654321098')).toBe('987654321098');
    expect(extractListingId('texto qualquer')).toBeUndefined();
  });

  it('prioriza correspondência exata por listingId mesmo com título diferente', () => {
    const res = matchProduct(sampleProducts, 'Celular seminovo', '123456789012345');
    expect(res.product?.id).toBe('p1');
    expect(res.matchSource).toBe('listing_id');
    expect(res.score).toBe(1);
  });

  it('casa por palavras-chave ignorando acentos e caixa', () => {
    const res = matchProduct(sampleProducts, 'Vendo Sofa Retratil lindo em ótimo estado');
    expect(res.product?.id).toBe('p2');
    expect(res.matchSource).toBe('keyword');
  });

  it('casa por similaridade de título quando keywords não batem', () => {
    const prodWithoutKeywords: ProductItem[] = [
      { ...sampleProducts[0], listingUrlOrId: '', matchKeywords: [] },
    ];
    const res = matchProduct(prodWithoutKeywords, 'iPhone 13 Azul 128GB usado');
    expect(res.product?.id).toBe('p1');
    expect(res.matchSource).toBe('title_similarity');
  });

  it('retorna null quando nenhum produto é suficientemente parecido', () => {
    const res = matchProduct(sampleProducts, 'Bicicleta Aro 29 Shimano');
    expect(res.product).toBeNull();
    expect(res.matchSource).toBe('none');
  });
});
