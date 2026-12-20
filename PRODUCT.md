# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Vendedores individuais e pequenos comerciantes no Brasil que atendem compradores pelo Facebook Marketplace no navegador desktop (Chrome / Chromium). Operam várias conversas simultâneas, frequentemente respondendo dúvidas repetitivas sobre disponibilidade, bairro de retirada, envio, pagamento e negociação.

## Product Purpose

Automatizar e assistir respostas do Facebook Marketplace diretamente sobre a aba do Inbox usando IA configurada pelo próprio usuário (OpenRouter ou Google Gemini). Reduzir o tempo de resposta sem perder controle humano sobre negociações sensíveis, dúvidas inéditas, propostas de troca ou suspeitas de golpe.

## Positioning

Extensão Chrome MV3 local-first sem backend próprio: aprende o jeito real de escrever do vendedor a partir das próprias conversas (bloqueando mensagens geradas pela própria IA), permite ajustar regras em linguagem natural via Chat IA com desfazer, e sincroniza anúncios e PDFs de contexto diretamente com proteção de triagem.

## Operating Context

- **Popup (`360px`)**: controle rápido de ligar/pausar automação, troca de modo (`Rascunho` / `Automático`), status da conexão com Inbox e provedor de IA, e métricas do dia.
- **SidePanel (`320px–400px`)**: trabalho contínuo lado a lado com o Facebook — fila de revisão com rascunhos editáveis e toggle por conversa, Chat IA de ajuste, logs de atividade e playground de simulação.
- **Options (aba inteira)**: configuração completa de IA & Modelos, Chat IA, Perfil do vendedor, Estilo & Voz, Produtos (sync do Facebook + PDF + backup JSON), Automação (regras, temporização, Discord Webhook) e Diagnóstico.
- **Overlays injetados no Facebook**: toggle de IA por conversa na barra de ações do chat, barra de progresso do scanner de estilo e barra flutuante de seleção de anúncios em Shadow DOM.

## Capabilities and Constraints

- Chrome Manifest V3: sem scripts inline ou recursos externos bloqueados por CSP.
- Todo estado e chaves ficam em `chrome.storage.local`; sem servidor intermediário.
- Interface e mensagens em português brasileiro (PT-BR).
- Provedores suportados: OpenRouter (OAuth PKCE ou API Key) e Google Gemini (API Key ou Google OAuth).
- Scripts injetados via `chrome.scripting.executeScript` (como o seletor de anúncios) precisam permanecer funções 100% autocontidas.
- Preferência de tema (`light`, `dark`, `system`) com padrão inicial `light` preservado.

## Brand Commitments

- Nome: **Marketplace AutoReply AI**.
- Tom de voz na interface: direto, objetivo, em PT-BR natural, sem jargão técnico desnecessário fora das telas de Diagnóstico e Modelos.
- Aderência visual ao ecossistema Facebook / Messenger para reduzir atrito cognitivo ao operar ao lado do Inbox real.

## Product Principles

1. **Segurança antes de velocidade**: na dúvida, escalar para revisão humana com motivo explícito.
2. **Controle imediato e reversível**: pausar globalmente, desligar IA por conversa ou desfazer ajustes do Chat IA em um clique.
3. **Zero poluição do estilo**: nunca estudar mensagens geradas pela própria IA ao aprender a voz do vendedor.
4. **Familiaridade operacional**: controles e estados previsíveis, claros nos temas claro e escuro, com foco visível e operação por teclado.

## Accessibility & Inclusion

- Contraste mínimo WCAG AA (≥ 4.5:1 em texto normal e badges pequenos; ≥ 3:1 em ícones/indicadores grandes).
- Associação explícita de rótulos (`htmlFor` / `id` / `aria-labelledby`) em todos os controles de formulário e `aria-label` em botões só-ícone.
- Suporte completo a teclado (tabs com setas, `Select`, `SegmentedControl`, `Escape`) e respeito a `prefers-reduced-motion` preservando feedback sutil de estado.
