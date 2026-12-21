# Política de Privacidade — Marketplace AutoReply AI

Última atualização: 2026-12-19

A extensão **Marketplace AutoReply AI** valoriza a privacidade dos usuários. Esta política descreve como os dados são tratados durante o uso da extensão.

## 1. Armazenamento Local e Ausência de Servidor Próprio
A extensão **não possui servidor próprio** e o desenvolvedor **não coleta, armazena, vende ou acessa** seus dados em servidores externos. Todas as configurações, catálogo de produtos, fichas importadas de PDF, perfil de atendimento, perfil de estilo do vendedor, histórico do Chat IA Coach, fila de revisão, logs de atividade, tokens OAuth e chaves de API ficam armazenados exclusivamente no navegador do usuário via `chrome.storage.local` (e estado efêmero de execução via `chrome.storage.session`).

## 2. Dados Acessados e Processamento via Serviços Configurados pelo Usuário
Para executar sua finalidade principal (auxiliar e automatizar respostas de vendas no Facebook Marketplace), a extensão acessa sob demanda ou enquanto o usuário mantém a aba aberta:
- **Comunicações pessoais (`facebook.com/marketplace/inbox` e `facebook.com/messages`):** mensagens trocadas na conversa do chat do Marketplace para gerar rascunhos/respostas e, quando habilitado pelo usuário, capturar amostras de respostas do próprio vendedor para aprendizado de estilo (`styleLearning`, com mascaramento automático de CPF, telefone, e-mail, CEP, URLs e chaves Pix antes da análise).
- **Conteúdo de anúncios (`facebook.com/marketplace/you/selling` e `facebook.com/marketplace/item/*`):** título, preço, condição, status e descrição dos anúncios selecionados voluntariamente pelo usuário ao usar o importador de anúncios.
- **Arquivos locais importados voluntariamente (PDF / Kit Anúncio):** processados localmente no navegador via `pdfjs-dist` para preencher especificações do catálogo de produtos.
- **Informações de identificação pessoal:** nome exibido do comprador na conversa e informações informadas voluntariamente pelo vendedor no perfil de atendimento (como bairro/cidade para retirada).

Esses dados são enviados exclusivamente para:
- O provedor de Inteligência Artificial escolhido e autenticado pelo próprio usuário (**OpenRouter** ou **Google Gemini API**) para gerar respostas, organizar fichas de produtos, analisar o estilo de escrita do vendedor ou responder ao **Chat IA Coach** (que recebe um resumo do perfil, regras e catálogo para sugerir ajustes).
- Um **Webhook do Discord** informado opcionalmente pelo usuário (mediante permissão opcional concedida sob demanda via `optional_host_permissions`), caso ele ative notificações externas para itens que precisem de revisão humana ou em caso de erro crítico.
- Serviços públicos de geolocalização e rotas (**ViaCEP**, **Photon / OpenStreetMap**, **Nominatim / OpenStreetMap** e **OSRM**) somente quando o usuário ativa voluntariamente o recurso **Entrega & GPS** (mediante permissão opcional concedida sob demanda via `optional_host_permissions`). Apenas o termo geográfico detectado (bairro, cidade, referência ou CEP) — nunca o texto completo da conversa ou o nome do comprador — é consultado, com cache local em `chrome.storage.local`.

## 3. Autenticação
Quando o usuário utiliza o login via OAuth (OpenRouter PKCE ou Google Gemini OAuth), a autenticação é realizada diretamente com o provedor oficial por meio de `chrome.identity`. Nenhuma senha do usuário é coletada pela extensão.

## 4. Compartilhamento e Retenção de Dados
A extensão não vende, não aluga e não transfere dados de usuários para fins publicitários, corretoras de dados ou análise de crédito. O usuário pode apagar todos os dados armazenados localmente a qualquer momento limpando os logs/configurações na extensão ou desinstalando-a.

## 5. Contato
Para dúvidas ou solicitações sobre privacidade, utilize o e-mail de contato do publisher exibido na página da extensão na Chrome Web Store.
