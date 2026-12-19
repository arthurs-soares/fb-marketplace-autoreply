export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function generateCodeVerifier(byteLength = 48): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return base64UrlEncode(bytes);
}

export async function deriveCodeChallengeS256(verifier: string): Promise<string> {
  const encoded = new TextEncoder().encode(verifier);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return base64UrlEncode(new Uint8Array(digest));
}

export function buildOpenRouterAuthUrl(redirectUri: string, codeChallenge: string): string {
  const url = new URL('https://openrouter.ai/auth');
  url.searchParams.set('callback_url', redirectUri);
  url.searchParams.set('code_challenge', codeChallenge);
  url.searchParams.set('code_challenge_method', 'S256');
  return url.toString();
}

export async function exchangeOpenRouterCode(
  code: string,
  codeVerifier: string,
  fetchImpl: typeof fetch = fetch
): Promise<{ apiKey: string; userId?: string }> {
  const response = await fetchImpl('https://openrouter.ai/api/v1/auth/keys', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      code,
      code_verifier: codeVerifier,
      code_challenge_method: 'S256',
    }),
  });

  if (!response.ok) {
    const bodyText = await response.text().catch(() => '');
    throw new Error(
      `Falha ao trocar código OAuth no OpenRouter (HTTP ${response.status})${bodyText ? `: ${bodyText.slice(0, 180)}` : ''}`
    );
  }

  const data = (await response.json()) as { key?: string; user_id?: string };
  if (!data.key || typeof data.key !== 'string') {
    throw new Error('OpenRouter não retornou uma API Key válida.');
  }

  return {
    apiKey: data.key,
    userId: data.user_id,
  };
}

export async function connectOpenRouterWithPKCE(): Promise<{ apiKey: string; userId?: string }> {
  if (!chrome.identity?.launchWebAuthFlow || !chrome.identity?.getRedirectURL) {
    throw new Error(
      'Este navegador não suporta chrome.identity.launchWebAuthFlow. Cole sua API Key do OpenRouter manualmente.'
    );
  }

  const verifier = generateCodeVerifier(48);
  const challenge = await deriveCodeChallengeS256(verifier);
  const redirectUri = chrome.identity.getRedirectURL('openrouter');
  const authUrl = buildOpenRouterAuthUrl(redirectUri, challenge);

  const callbackUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl,
    interactive: true,
  });

  if (!callbackUrl) {
    throw new Error('Login no OpenRouter cancelado.');
  }

  const code = new URL(callbackUrl).searchParams.get('code');
  if (!code) {
    throw new Error('Código de autorização não encontrado no retorno do OpenRouter.');
  }

  return exchangeOpenRouterCode(code, verifier);
}
