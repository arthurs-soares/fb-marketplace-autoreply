# Política de Privacidade — Marketplace AutoReply AI

Última atualização: 2026-12-19

A extensão **Marketplace AutoReply AI** valoriza a privacidade dos usuários. Esta política descreve como os dados são tratados durante o uso da extensão.

## 1. Armazenamento Local e Ausência de Servidor Próprio
A extensão **não possui servidor próprio** e o desenvolvedor **não coleta, armazena, vende ou acessa** seus dados em servidores externos. Todas as configurações, catálogo de produtos, perfil de atendimento, fila de revisão, logs de atividade, tokens OAuth e chaves de API ficam armazenados exclusivamente no navegador do usuário via `chrome.storage.local`.

## 2. Dados Acessados e Processamento via Serviços Configurados pelo Usuário
Para executar sua finalidade principal (auxiliar e automatizar respostas no Facebook Marketplace), a extensão lê na aba ativa de `facebook.com/marketplace/inbox` ou `facebook.com/messages`:
- **Comunicações pessoais:** mensagens trocadas na conversa do chat.
- **Conteúdo do site:** título do anúncio, preço exibido e URL da conversa.
- **Informações de identificação pessoal:** nome exibido do comprador na conversa e informações informadas voluntariamente pelo vendedor no perfil de atendimento (como bairro/cidade para retirada).

Esses dados são enviados exclusivamente para:
- O provedor de Inteligência Artificial escolhido e autenticado pelo próprio usuário (**OpenRouter** ou **Google Gemini API**) para gerar rascunhos ou respostas.
- Um **Webhook do Discord** informado opcionalmente pelo usuário, caso ele ative notificações externas para itens que precisem de revisão humana ou em caso de erro crítico.

## 3. Autenticação
Quando o usuário utiliza o login via OAuth (OpenRouter PKCE ou Google Gemini OAuth), a autenticação é realizada diretamente com o provedor oficial por meio de `chrome.identity`. Nenhuma senha do usuário é coletada pela extensão.

## 4. Compartilhamento e Retenção de Dados
A extensão não vende, não aluga e não transfere dados de usuários para fins publicitários, corretoras de dados ou análise de crédito. O usuário pode apagar todos os dados armazenados localmente a qualquer momento limpando os logs/configurações na extensão ou desinstalando-a.

## 5. Contato
Para dúvidas ou solicitações sobre privacidade, utilize o e-mail de contato do publisher exibido na página da extensão na Chrome Web Store.
