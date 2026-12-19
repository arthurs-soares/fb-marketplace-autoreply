import { base64UrlEncode } from './openrouterPkce';

const GOOGLE_GEMINI_SCOPES = [
  'https://www.googleapis.com/auth/generative-language',
  'https://www.googleapis.com/auth/cloud-platform',
].join(' ');

export interface GoogleOAuthResult {
  accessToken: string;
  expiresAt: number;
  email?: string;
}

export function getGoogleOAuthRedirectUri(): string {
  if (typeof chrome !== 'undefined' && chrome.identity?.getRedirectURL) {
    return chrome.identity.getRedirectURL('google-gemini');
  }
  return 'https://<extension-id>.chromiumapp.org/google-gemini';
}

export function buildGoogleOAuthUrl(
  clientId: string,
  redirectUri: string,
  state: string
): string {
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', clientId.trim());
  url.searchParams.set('redirect_uri', redirectUri);
  url.searchParams.set('response_type', 'token');
  url.searchParams.set('scope', GOOGLE_GEMINI_SCOPES);
  url.searchParams.set('include_granted_scopes', 'true');
  url.searchParams.set('prompt', 'select_account consent');
  url.searchParams.set('state', state);
  return url.toString();
}

export function parseGoogleImplicitCallback(
  callbackUrl: string,
  expectedState: string,
  now = Date.now()
): GoogleOAuthResult {
  const parsed = new URL(callbackUrl);
  const hashStr = parsed.hash.startsWith('#') ? parsed.hash.slice(1) : parsed.hash;
  const params = new URLSearchParams(hashStr || parsed.search);

  const error = params.get('error');
  if (error) {
    throw new Error(`Google OAuth retornou erro: ${error}`);
  }

  const returnedState = params.get('state');
  if (returnedState !== expectedState) {
    throw new Error('Falha de validação de segurança (state OAuth divergente).');
  }

  const accessToken = params.get('access_token');
  if (!accessToken) {
    throw new Error('Access token não encontrado no retorno do Google OAuth.');
  }

  const expiresInSec = Number(params.get('expires_in') ?? '3600');
  const safeExpiresInSec = Number.isFinite(expiresInSec) && expiresInSec > 60 ? expiresInSec : 3600;
  // Subtrai 60s de margem de segurança antes da expiração real
  const expiresAt = now + (safeExpiresInSec - 60) * 1000;

  return { accessToken, expiresAt };
}

export async function connectGoogleGeminiOAuth(clientId: string): Promise<GoogleOAuthResult> {
  const trimmed = clientId.trim();
  if (!trimmed) {
    throw new Error('Informe o OAuth Client ID do Google Cloud para entrar com sua conta Google.');
  }
  if (!chrome.identity?.launchWebAuthFlow || !chrome.identity?.getRedirectURL) {
    throw new Error(
      'Este navegador não suporta chrome.identity.launchWebAuthFlow. Utilize a API Key do Google Gemini.'
    );
  }

  const stateBytes = new Uint8Array(24);
  crypto.getRandomValues(stateBytes);
  const state = base64UrlEncode(stateBytes);

  const redirectUri = getGoogleOAuthRedirectUri();
  const authUrl = buildGoogleOAuthUrl(trimmed, redirectUri, state);

  const callbackUrl = await chrome.identity.launchWebAuthFlow({
    url: authUrl,
    interactive: true,
  });

  if (!callbackUrl) {
    throw new Error('Autenticação Google cancelada.');
  }

  return parseGoogleImplicitCallback(callbackUrl, state);
}
