# Guia de Submissão — Chrome Web Store (Marketplace AutoReply AI)

Documento consolidado com todos os textos, justificativas de permissões e checklist exigidos pelo **Chrome Web Store Developer Dashboard**.

---

## 1. Metadados da Listagem

- **Título (24/45 chars):** `Marketplace AutoReply AI`
- **Descrição curta / Manifest (131/132 chars):**
  `Auto-reply inteligente com OpenRouter ou Google Gemini API para mensagens do Facebook Marketplace, com triagem para revisão humana.`
- **Categoria recomendada:** Produtividade (Productivity) ou Compras (Shopping)
- **Idioma principal:** Português (Brasil)

### Descrição Longa Sugerida (Problema → Solução → Benefícios → CTA)

> Responda compradores do Facebook Marketplace em segundos — sem perder vendas por demora e sem abrir mão do controle.
>
> O **Marketplace AutoReply AI** é um assistente MV3 100% local (sem servidor intermediário) que conecta sua própria conta **OpenRouter** ou **Google Gemini API** para atender mensagens recebidas no Facebook Marketplace.
>
> **Principais recursos:**
> - **Modo Rascunho e Auto + Triagem:** valide respostas antes de enviar ou ative respostas automáticas com trava de confiança mínima e escalonamento para a Fila de Revisão sempre que houver oferta abaixo do mínimo, pedido de troca, mídia sem texto ou dúvida.
> - **Catálogo de Produtos + Importador do Facebook + PDF:** importe seus anúncios selecionados diretamente de *Seus anúncios* ou de arquivos PDF e deixe a IA organizar especificações e FAQs.
> - **Aprendizado do seu Estilo:** aprende como você escreve (com mascaramento automático de dados sensíveis como CPF, telefone, e-mail e Pix) para soar natural.
> - **Chat IA Coach e Playground:** teste respostas fora do Facebook e ajuste regras/perfil conversando com a IA.
> - **Privacidade em 1º lugar:** suas chaves de API e configurações ficam somente no seu navegador (`chrome.storage.local`). Notificações opcionais no Discord só solicitam permissão se você ativar o Webhook.

---

## 2. Declaração de Finalidade Única (Single Purpose)

> Assistir e automatizar respostas de vendedores às mensagens de compradores no Facebook Marketplace, usando o provedor de IA configurado pelo próprio usuário (OpenRouter ou Google Gemini) com triagem para revisão humana.

---

## 3. Justificativa das Permissões (Pronto para colar no CWS Dashboard)

| Permissão | Justificativa técnica |
| :--- | :--- |
| `storage` | Armazena localmente no navegador (`chrome.storage.local` e `chrome.storage.session`) as configurações do vendedor, catálogo de produtos, fila de revisão, logs e credenciais do provedor de IA escolhido pelo usuário. |
| `alarms` | Executa o Watchdog periódico (a cada 1 minuto) para manter o monitoramento ativo no Manifest V3 e agenda retentativas de processamento de mensagens sem depender de `setTimeout` longos. |
| `tabs` | Localiza abas abertas de `facebook.com/marketplace/inbox`, `facebook.com/messages/*` e `facebook.com/marketplace/you/selling`, impede a hibernação da aba pelo Chrome Memory Saver (`autoDiscardable: false`) e foca a conversa correta ao aprovar um rascunho. |
| `scripting` | Reinjeta o content script local (`content.js`) caso a aba já estivesse aberta antes da instalação/atualização, envia texto com segurança no editor Lexical do Facebook (`world: 'MAIN'`) e injeta a barra de seleção de anúncios em `/marketplace/you/selling` apenas quando acionada pelo usuário. |
| `notifications` | Exibe notificações desktop quando uma conversa exige intervenção humana ou quando há falha crítica de autenticação na API de IA. |
| `identity` | Permite autenticação oficial via `chrome.identity.launchWebAuthFlow` com OpenRouter (OAuth PKCE) ou conta Google para a Google Gemini API, sem coletar senhas. |
| `sidePanel` | Exibe o Painel Lateral persistente com Fila de Revisão Humana, Chat IA Coach, Logs de Atividade e Playground de testes ao lado da aba do Facebook. |
| `host_permissions` (`facebook.com/marketplace/*`, `facebook.com/messages/*`) | Estritamente limitado às rotas do Marketplace e Messenger usadas para ler conversas de compra/venda, enviar respostas aprovadas e importar anúncios selecionados pelo vendedor. |
| `host_permissions` (`openrouter.ai/*`, `generativelanguage.googleapis.com/*`) | Comunicação HTTPS direta do navegador do usuário com a API oficial do provedor de IA escolhido para listar modelos e gerar respostas JSON. |
| `optional_host_permissions` (`discord.com/*`, `discordapp.com/*`, `ptb.discord.com/*`, `canary.discord.com/*`) | Solicitada somente sob demanda quando o usuário ativa ou testa notificações opcionais via Webhook do Discord. |

### Nota para o Revisor da CWS sobre `world: 'MAIN'` (Zero Remote Code)

Todo o código executado via `chrome.scripting.executeScript({ world: 'MAIN', func: ... })` é **100% local e empacotado dentro da extensão** (sem `eval`, sem `new Function`, sem scripts externos). O uso de `MAIN` world é estritamente necessário porque:
1. O campo de mensagem do Facebook Messenger/Marketplace utiliza o editor **Lexical** com handlers internos do React, que não respondem de forma confiável a mutações diretas de DOM no *isolated world*.
2. A página `/marketplace/you/selling` expõe metadados completos do anúncio apenas na árvore React/Relay em memória durante a seleção explícita iniciada pelo usuário.

---

## 4. Checklist Pré-Submissão & Assets Pendentes

- [x] `manifest_version: 3` com CSP explícita (`script-src 'self'; object-src 'self';`)
- [x] Ícones gerados em `16`, `24`, `32`, `48`, `128` px (`npm run icons`)
- [x] Pacote validado via `npm run package` → `dist.zip`
- [x] `PRIVACY.md` atualizado com todos os fluxos de dados atuais
- [ ] **Hospedar `PRIVACY.md` em URL HTTPS pública** (ex.: GitHub Pages ou página pública do repositório) e informar essa URL no CWS Developer Dashboard → Privacy Practices
- [ ] **Small Promo Tile (`440x280` PNG sem transparência):** criar arte promocional para exibição em destaque na CWS
- [ ] **Screenshots adicionais (`1280x800` PNG, total recomendado 3–5):** atualmente há 1 screenshot em `store/screenshot-1280x800.png`; capturar telas adicionais do Popup, Fila de Revisão no Side Panel, Chat IA Coach e Catálogo de Produtos (em tema escuro e/ou claro)
- [ ] **Preencher aba Privacy Practices** no Dashboard declarando uso limitado de Comunicações Pessoais e Conteúdo do Site exclusivamente para a funcionalidade principal (sem venda/anúncios)
