# Marketplace AutoReply AI — Extensão Chrome / Chromium (MV3)

Extensão Manifest V3 para responder automaticamente mensagens recebidas no **Facebook Marketplace**, usando **OpenRouter** (OAuth PKCE com login Google em 1 clique ou API Key) ou **Google Gemini API Direta** (Conta Google OAuth 2.0 ou API Key), com **triagem inteligente para Revisão Humana** sempre que houver dúvida.

## Como instalar no navegador (Modo do desenvolvedor)

1. Gere o pacote de produção (se ainda não gerou):
   ```powershell
   npm install
   npm run build
   ```
2. Abra o navegador (Google Chrome, Edge, Brave, Opera ou Vivaldi) e acesse:
   - Chrome: `chrome://extensions`
   - Edge: `edge://extensions`
   - Brave: `brave://extensions`
3. Ative **Modo do desenvolvedor** (canto superior direito).
4. Clique em **Carregar sem compactação** (*Load unpacked*) e selecione a pasta gerada na raiz do projeto:
   ```text
   ./dist
   ```

## Primeiros passos recomendados

1. Clique no ícone da extensão → **Configurações**:
   - Em **IA & Modelos**: conecte via **OpenRouter** (botão *Conectar com OpenRouter* — entra com sua conta Google em 1 clique) ou **Google Gemini (Direto)**, carregue os modelos, escolha seu modelo preferido e clique em **Testar conexão**.
   - Em **Perfil Global**: preencha cidade/bairro (sem endereço completo), regras de retirada, entrega, pagamento e tom de voz.
   - Em **Produtos**: cadastre seus anúncios com descrição detalhada, preço anunciado, valor mínimo e política de negociação.
2. Abra o **Painel Lateral** → aba **Testar IA (Playground)** e simule perguntas de compradores antes de ativar no Facebook.
3. Abra `https://www.facebook.com/marketplace/inbox`, vá em **Configurações → Diagnóstico DOM** e clique em **Testar / Calibrar Seletores na Aba**.
4. Mantenha inicialmente em **Modo Rascunho** (padrão) para validar os primeiros atendimentos na aba **Revisão** do Painel Lateral. Quando estiver satisfeito, alterne para **Auto + Triagem** no Popup.

## Operação contínua

A extensão mantém um Watchdog (`chrome.alarms` a cada 1 min) e define `autoDiscardable: false` na aba do Facebook Marketplace para impedir o Chrome Memory Saver de hiberná-la. Para operar continuamente, basta manter o PC ligado (sem suspender/hibernar), o navegador aberto e a aba `facebook.com/marketplace/inbox` logada.

## Scripts de desenvolvimento

- `npm run icons` — regenera `public/icons/icon-{16,24,32,48,128}.png` a partir de `scripts/icon-master.png`
- `npm run dev` — executa o build do Vite em modo watch para iteração local
- `npm run typecheck` — checagem estrita TypeScript
- `npm run test` — executa toda a suíte unitária e de integração Vitest
- `npm run build` — valida tipos e gera `dist/` pronto para o navegador
- `npm run package` — executa o build, valida o `dist/manifest.json` + arquivos obrigatórios e gera `dist.zip` pronto para submissão na Chrome Web Store
