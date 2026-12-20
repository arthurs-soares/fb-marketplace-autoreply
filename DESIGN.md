---
name: "Marketplace AutoReply AI"
description: "Console operacional em português inspirado no Facebook/Messenger para atendimento assistido por IA no Marketplace."
colors:
  canvas-light: "#f0f2f5"
  surface-light: "#ffffff"
  surface-alt-light: "#f7f8fa"
  input-light: "#f0f2f5"
  divider-light: "#ced0d4"
  divider-subtle-light: "#e4e6eb"
  text-primary-light: "#050505"
  text-secondary-light: "#65676b"
  canvas-dark: "#18191a"
  surface-dark: "#242526"
  surface-alt-dark: "#2c2d2f"
  input-dark: "#3a3b3c"
  divider-dark: "#3e4042"
  divider-subtle-dark: "#323436"
  text-primary-dark: "#e4e6eb"
  text-secondary-dark: "#b0b3b8"
  text-muted-dark: "#9a9da3"
  messenger-blue: "#0866ff"
  messenger-blue-hover: "#075ce5"
  messenger-blue-text-light: "#0064d1"
  messenger-blue-text-dark: "#70b4ff"
  active-tint-light: "#ebf5ff"
  active-tint-dark: "rgba(45, 136, 255, 0.2)"
  success-green: "#31a24c"
  success-soft-light: "#e7f6ec"
  success-text-light: "#1e7e34"
  success-text-dark: "#6ce08a"
  danger-red-light: "#e41e3f"
  danger-red-badge-dark: "#c81e3b"
  danger-soft-light: "#fce8ec"
  danger-text-light: "#c81e3b"
  danger-text-dark: "#ff7a8f"
  warning-amber: "#d97706"
  warning-soft-light: "#fef5dc"
  warning-text-light: "#854d0e"
  warning-text-dark: "#fcd364"
  accent-purple-soft-light: "#f3e8ff"
  accent-purple-text-light: "#7e22ce"
  accent-purple-text-dark: "#d8b4fe"
typography:
  page-title:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
    lineHeight: 1.25
    letterSpacing: "-0.02em"
  brand-title:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.0625rem"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.015em"
  metric-value:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "1.375rem"
    fontWeight: 700
    lineHeight: 1.15
    letterSpacing: "-0.02em"
  card-title:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.9375rem"
    fontWeight: 700
    lineHeight: 1.3
  nav-item:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 600
    lineHeight: 1.3
  body:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 600
    lineHeight: 1.35
  caption:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
  badge:
    fontFamily: "\"Segoe UI\", Helvetica, Arial, -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
    lineHeight: 1
rounded:
  control: "6px"
  card: "8px"
  input: "8px"
  bubble: "18px"
  composer: "20px"
  pill: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.messenger-blue}"
    textColor: "#ffffff"
    rounded: "{rounded.control}"
    padding: "8px 14px"
  button-primary-hover:
    backgroundColor: "{colors.messenger-blue-hover}"
  button-secondary:
    backgroundColor: "{colors.divider-subtle-light}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.control}"
    padding: "8px 14px"
  button-tint:
    backgroundColor: "{colors.active-tint-light}"
    textColor: "{colors.messenger-blue-text-light}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  button-warning-tint:
    backgroundColor: "{colors.warning-soft-light}"
    textColor: "{colors.warning-text-light}"
    rounded: "{rounded.control}"
    padding: "8px 12px"
  button-danger-tint:
    backgroundColor: "{colors.danger-soft-light}"
    textColor: "{colors.danger-text-light}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
  card:
    backgroundColor: "{colors.surface-light}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.card}"
    padding: "20px"
  input:
    backgroundColor: "{colors.input-light}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.input}"
    padding: "8px 12px"
  badge-counter:
    backgroundColor: "{colors.danger-red-light}"
    textColor: "#ffffff"
    rounded: "{rounded.pill}"
    padding: "3px 6px"
---

# Design System: Marketplace AutoReply AI

## Overview

**Creative North Star: "Native Messenger Console"**

O Marketplace AutoReply AI opera lado a lado com o Inbox real do Facebook Marketplace. Por isso a interface evita ornamentos, gradientes decorativos ou tipografias exibicionistas e abraça familiaridade operacional: superfícies limpas em duas camadas neutras, um único azul de ação, tipografia do sistema e feedback imediato em claro e escuro.

A ambição de design aparece em precisão, contraste e ritmo previsível. Controles de mesma função compartilham exatamente o mesmo formato, tamanho de fonte (`13px`), foco visível e conjunto de estados em Popup, SidePanel, Options e overlays injetados no Facebook.

**Key Characteristics:**
- Superfícies neutras em camadas (`bg` → `surface` → `surface-alt`) sem gradientes decorativos.
- Azul Messenger único para ações primárias, seleção ativa, foco e estado ligado.
- Escala tipográfica fixa e compacta (razão ~1.15) voltada ao modo *Operate*.
- Paridade total de contraste WCAG AA (≥ 4.5:1) entre temas claro e escuro.
- Overlays injetados no Facebook sincronizados com os mesmos tokens canônicos.

## Colors

Paleta contida baseada em neutros do Facebook Web com quatro acentos semânticos estritamente funcionais.

### Primary
- **Messenger Blue** (`#0866ff`, hover `#075ce5`): botões primários, indicador de aba ativa, toggle ligado e bolha de saída do vendedor.
- **Messenger Blue Text** (`#0064d1` no claro / `#70b4ff` no escuro): texto e ícones sobre superfícies tintadas azuis (`active-tint`) com contraste AA garantido.

### Neutral
- **Canvas** (`#f0f2f5` claro / `#18191a` escuro): fundo base das três superfícies.
- **Surface** (`#ffffff` claro / `#242526` escuro): cards, topbar, composer e modais leves.
- **Surface Alt** (`#f7f8fa` claro / `#2c2d2f` escuro): áreas aninhadas sutis (listas de modelos, logs, exemplos).
- **Input / Secondary** (`#f0f2f5` / `#e4e6eb` claro; `#3a3b3c` escuro): campos de formulário, botões secundários e círculos de ícone.
- **Dividers** (`#ced0d4` / `#e4e6eb` claro; `#3e4042` / `#323436` escuro): linhas de separação interna e bordas sutis de card.
- **Text Primary / Secondary / Muted**: `#050505` / `#65676b` no claro; `#e4e6eb` / `#b0b3b8` / `#9a9da3` no escuro.

### Semantic
- **Success Green** (`#31a24c`, soft `#e7f6ec`, text `#1e7e34` claro / `#6ce08a` escuro): conexão ativa, IA ligada, ajuste aplicado.
- **Danger Red** (`#e41e3f` claro / `#f02849` escuro; badge `#e41e3f` claro / `#c81e3b` escuro; text `#c81e3b` claro / `#ff7a8f` escuro): erros, desconexão, descarte e contadores de pendência com texto branco ≥ 4.5:1.
- **Warning Amber** (`#d97706` claro / `#f7b928` escuro; soft `#fef5dc`, text `#854d0e` claro / `#fcd364` escuro): revisão humana, pausa manual e alertas não bloqueantes.
- **Domain Purple** (soft `#f3e8ff`, text `#7e22ce` claro / `#d8b4fe` escuro): exclusivo para badge de domínio *Estilo* no Chat IA.

### Named Rules
**The AA Contrast Rule.** Todo texto normal, rótulo, badge pequeno e texto sobre superfície tintada deve manter contraste ≥ 4.5:1 tanto no tema claro quanto no escuro (`#854d0e` no âmbar claro, `#70b4ff` no azul ativo escuro e `#c81e3b` no badge vermelho escuro).

**The State-Only Color Rule.** Cores semânticas (verde, âmbar, vermelho, roxo) só indicam estado, alerta ou domínio; nunca decoram fundos vazios ou elementos inativos.

## Typography

**Body / UI / Heading Font:** `"Segoe UI Historic", "Segoe UI", -apple-system, BlinkMacSystemFont, "Roboto", "Helvetica Neue", Helvetica, Arial, sans-serif`.
Mesma pilha nativa do Facebook Marketplace Desktop (Windows/macOS/Linux), sem download externo de fontes e com paridade total entre Popup, SidePanel, Options e overlays injetados.

**Monospace (dados técnicos apenas):** reservada exclusivamente para API keys, URIs OAuth, IDs de modelo e seletores CSS — timestamps, contagens, porcentagens e metadados usam a fonte sans-serif nativa com `tabular-nums`.

### Hierarchy
- **Page Title** (`700`, `24px`, `1.1667`, `-0.015em`): títulos `h2` de seção em Options (padrão Marketplace Seller Dashboard).
- **Metric Value** (`700`, `22px`, `1.15`, `-0.02em`, `tabular-nums`): contadores principais do Popup.
- **Brand Title** (`700`, `18px` Options / `15px` Popup / `14px` SidePanel): nome da extensão na topbar.
- **Card Title** (`700`, `17px`, `1.2`): cabeçalhos `h3` de cards e empty states.
- **Nav Item** (`500`–`600`, `15px`, `1.3333`): itens de navegação lateral.
- **Label** (`600`, `14px`, `1.35`): rótulos de campo (`<Field>`) e títulos de itens da lista de Produtos.
- **Toggle / Body Base** (`400`–`500`, `15px`, `1.3333`): base de `body`, descrições de seção e rótulos de `<Toggle>`.
- **Controls** (`400`–`500`, `13px`–`14px`, `1.35`): inputs, textareas, selects e botões.
- **Caption / Meta** (`400`–`500`, `12px`–`13px`, `1.3`, `tabular-nums`): descrições auxiliares, hints, timestamps e metadados.
- **Badge** (`600`, `11px`, `1`, `tabular-nums`): pílulas de status e contadores.

### Named Rules
**The Fixed Operate Scale Rule.** Nenhum campo de formulário usa `text-xs` misturado com `text-[13px]`; todo controle de entrada compartilha `13px` e a escala inteira fica restrita aos degraus `11 / 12 / 13 / 14 / 15 / 17 / 20 / 22px`.

## Layout

- **Popup:** largura fixa `360px`, padding interno `14px`, ritmo vertical `12px` entre cards. Estado de loading espelha a altura final via skeleton para evitar salto vertical.
- **SidePanel (`320px–400px`):** `h-screen flex flex-col overflow-hidden` em todas as abas, cabeçalho fixo com abas e área rolável com `scrollbar-gutter: stable` para eliminar layout shift horizontal ao trocar abas.
- **Options:** shell full-width estilo Facebook Marketplace Seller Dashboard — topbar fixa `56px` ponta a ponta (`px-4`), sidebar esquerda ancorada `260px` (`lg:280px`) com superfície `--fb-surface`, borda direita hairline, sticky (`top-14 h-[calc(100vh-3.5rem)]`) e controles de *Aparência* / *Painel lateral* no rodapé; área principal fluida (`min-w-0 flex-1 px-6 py-6 lg:px-8`) com conteúdo até `max-w-[1400px]`. No mobile/janela estreita (`<md`), a navegação vira barra horizontal rolável e o card *Aparência* desce para baixo do conteúdo principal.
- **Master-detail (Produtos):** grade `lg:grid-cols-[280px_minmax(0,1fr)] xl:grid-cols-[336px_minmax(0,1fr)]` (lista sticky `max-h-[calc(100vh-11.5rem)] overflow-y-auto` + editor fluido).
- **Cadência de espaçamento:** base de `4px` (`gap-1.5` 6px, `gap-2` 8px, `gap-3` 12px, `gap-4` 16px, `gap-5` 20px, `gap-6` 24px). Mais respiro entre cards (`20px`) do que dentro de grupos relacionados (`6px–12px`).

## Elevation & Depth

Hierarquia construída principalmente por camadas tonais (`bg` → `surface` → `surface-alt`) acompanhadas de sombras curtas e discretas.

**Shadow Vocabulary**
- **Card (`--fb-shadow-card`):** `0 1px 2px rgba(0, 0, 0, 0.1)` (claro) / `0 1px 2px rgba(0, 0, 0, 0.25)` (escuro), combinada com borda hairline sutil (`75%` de `--fb-divider-subtle`).
- **Topbar (`--fb-shadow-topbar`):** `0 2px 4px rgba(0, 0, 0, 0.08)` (claro) / linha `0 1px 0 #3e4042` (escuro).
- **Popover (`--fb-shadow-popover`):** `0 12px 28px rgba(0, 0, 0, 0.2), 0 2px 4px rgba(0, 0, 0, 0.1)` (claro) / variante mais profunda no escuro — restrita a menus suspensos e barras flutuantes injetadas.

## Shapes

- **Botões e controles de barra:** cantos suaves (`6px`).
- **Cards, inputs, textareas, notices e dropdowns:** cantos moderados (`8px`).
- **Bolhas de mensagem estilo Messenger:** `18px` com canto inferior ancorado em `4px`.
- **Composer do Chat IA:** `20px`.
- **Pílulas, avatares, badges, filtros e botões só-ícone:** totalmente arredondados (`9999px`).

## Components

- **Buttons** (`.fb-btn-primary`, `.fb-btn-secondary`, `.fb-btn-tint`, `.fb-btn-warning-tint`, `.fb-btn-danger-tint`): `inline-flex`, `font-weight: 600`, raio `6px`, transições rápidas (`120ms`), todos com estados `default`, `hover`, `focus-visible`, `active` (`scale(0.985)`) e `disabled` (`opacity: 0.45`).
- **Icon Circles** (`.fb-icon-circle`, `.fb-icon-circle-danger`): botões circulares `28px–36px` para ações secundárias e remoção, sempre com `aria-label`.
- **Inputs / Select / Textarea**: fundo tonal `--fb-input` com borda transparente que transita para `--fb-surface` + borda `--fb-blue` + anel suave de `2px` no foco.
- **Field**: associa `<label htmlFor>` ao controle via ID explícito ou render-prop, com slot de ação e hint `12px`.
- **Toggle**: switch acessível (`role="switch"`, `aria-checked`, foco visível, suporte a `disabled`).
- **SegmentedControl**: `role="radiogroup"` com `role="radio"`, `aria-checked` e navegação por setas.
- **Notice**: alerta inline (`role="status"` ou `role="alert"`) com ícone semântico `lucide-react` e fechamento opcional.
- **Badge / FilterChip / ProgressBar / Collapsible / Skeleton / SectionHeader / CardHeader**: primitivos compartilhados para eliminar HTML ad-hoc repetido entre seções.

## Do's and Don'ts

### Do:
- **Do** declarar estilos base e classes `.fb-*` dentro de `@layer base` e `@layer components` para manter utilitários Tailwind sem `!important`.
- **Do** associar todo `<Field>` ao seu controle usando `htmlFor`/`id` ou render-prop `(id) => ...`.
- **Do** importar tokens de `src/shared/designTokens.ts` nos overlays do content script (e manter `PICKER_TOKENS` sincronizado em `listingPickerScript.ts`).
- **Do** usar `tabular-nums` em contadores, preços, latências, horários e porcentagens.
- **Do** usar ícones `lucide-react` em todos os empty states, botões só-ícone e ações de barra.
- **Do** preservar feedback sutil de cor/opacidade em `prefers-reduced-motion: reduce`, removendo apenas pulsos e escalas.

### Don't:
- **Don't** usar `!important` em classes de utilidade (`!rounded-*`, `hover:!bg-*`).
- **Don't** misturar `text-xs` com `text-[13px]` em campos de formulário.
- **Don't** usar caracteres Unicode (`—`, `•`) ou emojis no lugar de ícones de interface.
- **Don't** usar texto cinza sobre fundos coloridos/tintados ou deixar pares abaixo de WCAG AA (4.5:1).
- **Don't** adicionar gradientes decorativos, glassmorphism supérfluo ou animações de entrada coreografadas.
- **Don't** aplicar `overflow-hidden` sem altura consistente entre abas causando salto horizontal de scrollbar.
