import { describe, expect, it } from 'vitest';
import { buildMarketplacePrompt } from '../core/ai/promptBuilder';
import {
  buildProductFromParsedPdf,
  cleanPdfText,
  parseKitAnuncioPdf,
} from '../core/pdf/kitAnuncioParser';
import { matchProduct } from '../core/productMatcher';
import { reconstructPageLines } from '../core/pdf/pdfExtractor';
import { DEFAULT_SELLER_PROFILE } from '../shared/defaults';

const ATTACK_SHARK_TEXT = `
Kit de Anúncio Mouse Attack Shark X8 Plus Preto
1. CÓDIGO SKU
ATTACKSHARK-X8PLUS-PRETO
2. MARCA
Attack Shark
3. TÍTULO PADRÃO (Facebook Marketplace / OLX)
Mouse Gamer Sem Fio Attack Shark X8 Plus Preto PAW3395 Pro 55g Tri-Mode
4. TÍTULO CURTO (WhatsApp Business)
Mouse Attack Shark X8 Plus - Preto
5. DESCRIÇÃO — FACEBOOK MARKETPLACE (com caractere invisível)
Mouse Gamer Sem Fio Ultraleve Attack Shark X8 Plus Preto Fosco. Produto novo/aberto apenas para conferência e fotos.
Principais destaques:
- Sensor óptico PixArt PAW3395PRO (ajuste de 50 a 40.000 DPI, 700 IPS e aceleração 60G)
- Conexão Tri-Mode: 2.4 GHz sem fio, Bluetooth e com fio USB-C
O que vem na caixa:
- 1x Mouse Attack Shark X8 Plus Preto Fosco
- [Conferir receptor USB 2.4 GHz, cabo USB-C, grip tape/skates e manual na caixa]
Qualquer dúvida chama no chat, respondo rápido!
6. DESCRIÇÃO — OLX (sem caractere invisível)
Texto repetido OLX
7. DESCRIÇÃO — INSTAGRAM (curta, com caractere invisível)
Texto curto Instagram
8. 20 TAGS AUDITADAS (Facebook Marketplace)
attack shark, attack shark x8, mouse gamer, mouse sem fio, mouse paw3395, logitech superlight, vxe dragonfly, delux m800, setup gamer
Kit de Anúncio — ATTACKSHARK-X8PLUS-PRETO Página 1 de 1
`;

const KZ_CIANO_TEXT = `
KIT DE ANÚNCIOS
KZ EDX Pro X — Ciano (Sem Microfone)
1. Ficha Técnica do Produto
Característica Detalhe
Modelo KZ EDX Pro X (Intra-auricular / In-Ear)
Cor Ciano translúcido
Microfone Não possui (versão sem microfone)
2. Facebook Marketplace — Conta 1
TÍTULO SUGERIDO
Fone de Ouvido KZ EDX Pro X Ciano (Sem Microfone) — Novo
DESCRIÇÃO
Condição: NOVO! (Aberto apenas para conferência).
\u2800
O KZ EDX Pro X na cor Ciano entrega graves firmes e som limpo.
Tags (Conta 1 — 20 tags): fone kz edx pro x, kz edx pro x ciano, fone kz ciano, fone gamer pc, kz original
3. Facebook Marketplace — Conta 2
DESCRIÇÃO
Texto duplicado conta 2
Kit de Anúncios — KZ EDX Pro X Ciano (Sem Microfone) Page 1 of 4
`;

describe('kitAnuncioParser & prompt PDF context', () => {
  it('remove caracteres invisíveis e rodapés de paginação', () => {
    const cleaned = cleanPdfText(
      'Linha 1\u2800\u200B\n\n\nPágina 1 de 2\nLinha 2\nKit de Anúncios — Teste Page 1 of 4'
    );
    expect(cleaned).toBe('Linha 1\n\nLinha 2');
  });

  it('parseia Template V1 (Attack Shark X8 Plus) filtrando concorrentes das matchKeywords', () => {
    const parsed = parseKitAnuncioPdf(
      ATTACK_SHARK_TEXT,
      'Kit_Anuncio_Mouse_Attack_Shark_X8_Plus_Preto.pdf',
      1
    );

    expect(parsed.template).toBe('kit_v1');
    expect(parsed.sku).toBe('ATTACKSHARK-X8PLUS-PRETO');
    expect(parsed.brand).toBe('Attack Shark');
    expect(parsed.title).toBe(
      'Mouse Gamer Sem Fio Attack Shark X8 Plus Preto PAW3395 Pro 55g Tri-Mode'
    );
    expect(parsed.description).toContain('PAW3395PRO');
    expect(parsed.description).not.toContain('Texto repetido OLX');
    expect(parsed.pendingChecks).toHaveLength(1);
    expect(parsed.pendingChecks[0]).toContain('Conferir receptor USB');

    const kwJoined = parsed.matchKeywords.join(' | ').toLowerCase();
    expect(kwJoined).not.toContain('logitech');
    expect(kwJoined).not.toContain('dragonfly');
    expect(kwJoined).not.toContain('delux');
    expect(kwJoined).not.toContain('setup gamer');

    const prod = buildProductFromParsedPdf(parsed);
    expect(matchProduct([prod], 'Attack Shark X8 Plus Preto').product?.id).toBe(prod.id);
    expect(matchProduct([prod], 'Logitech G Pro Superlight').product).toBeNull();
  });

  it('parseia Template V2 (KZ EDX Pro X Ciano) mantendo ficha técnica e sem duplicar conta 2', () => {
    const parsed = parseKitAnuncioPdf(
      KZ_CIANO_TEXT,
      'Kit de Anúncios - KZ EDX Pro X Ciano (Sem Microfone).pdf',
      4
    );

    expect(parsed.template).toBe('kit_v2');
    expect(parsed.title).toBe('Fone de Ouvido KZ EDX Pro X Ciano (Sem Microfone) — Novo');
    expect(parsed.description).toContain('Ficha Técnica:');
    expect(parsed.description).toContain('Ciano translúcido');
    expect(parsed.description).not.toContain('Texto duplicado conta 2');
    expect(parsed.description).not.toContain('\u2800');
  });

  it('injeta PDF extra no promptBuilder sem duplicar descrição idêntica e avisa sobre [Conferir ...]', () => {
    const parsed = parseKitAnuncioPdf(
      ATTACK_SHARK_TEXT,
      'Kit_Anuncio_Mouse_Attack_Shark_X8_Plus_Preto.pdf',
      1
    );
    const prod = buildProductFromParsedPdf(parsed);

    const promptSame = buildMarketplacePrompt({
      sellerProfile: DEFAULT_SELLER_PROFILE,
      matchedProduct: prod,
      listingTitle: prod.title,
      buyerName: 'Lucas',
      messages: [{ role: 'buyer', text: 'Qual o sensor?' }],
    });
    expect(promptSame.systemPrompt).toContain('[Conferir ...]');
    expect(promptSame.systemPrompt).not.toContain('=== DOCUMENTOS PDF ANEXADOS AO PRODUTO ===');

    prod.pdfDocuments!.push({
      id: 'extra-manual',
      fileName: 'manual-dpi.pdf',
      pageCount: 2,
      extractedText: 'Como alterar o polling rate: segure botão central por 3 segundos.',
      importedAt: Date.now(),
    });
    const promptExtra = buildMarketplacePrompt({
      sellerProfile: DEFAULT_SELLER_PROFILE,
      matchedProduct: prod,
      listingTitle: prod.title,
      buyerName: 'Lucas',
      messages: [{ role: 'buyer', text: 'Como muda o polling rate?' }],
    });
    expect(promptExtra.systemPrompt).toContain('=== DOCUMENTOS PDF ANEXADOS AO PRODUTO ===');
    expect(promptExtra.systemPrompt).toContain('manual-dpi.pdf');
    expect(promptExtra.systemPrompt).toContain('segure botão central por 3 segundos');

    // Após o produto ser consolidado pelo Estudo IA, não reenvia PDFs antigos já absorvidos
    prod.lastStudiedAt = Date.now() + 1000;
    const promptStudied = buildMarketplacePrompt({
      sellerProfile: DEFAULT_SELLER_PROFILE,
      matchedProduct: prod,
      listingTitle: prod.title,
      buyerName: 'Lucas',
      messages: [{ role: 'buyer', text: 'Ainda disponível?' }],
    });
    expect(promptStudied.systemPrompt).not.toContain('=== DOCUMENTOS PDF ANEXADOS AO PRODUTO ===');
    expect(promptStudied.systemPrompt).not.toContain('manual-dpi.pdf');
  });

  it('reconstrói linhas de PDF com ordenação transitiva mesmo com tokens desalinhados em Y', () => {
    const items = [
      { str: 'C', transform: [1, 0, 0, 1, 120, 100] },
      { str: 'B', transform: [1, 0, 0, 1, 60, 102] },
      { str: 'A', transform: [1, 0, 0, 1, 10, 101] },
      { str: 'L2-2', transform: [1, 0, 0, 1, 80, 80] },
      { str: 'L2-1', transform: [1, 0, 0, 1, 10, 81] },
    ];
    expect(reconstructPageLines(items)).toBe('A B C\nL2-1 L2-2');
  });
});
