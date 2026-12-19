import { describe, expect, it, vi } from 'vitest';
import { buildGoogleOAuthUrl, parseGoogleImplicitCallback } from '../core/auth/googleOAuth';
import {
  buildOpenRouterAuthUrl,
  deriveCodeChallengeS256,
  exchangeOpenRouterCode,
} from '../core/auth/openrouterPkce';

describe('OAuth PKCE OpenRouter & Google OAuth Gemini', () => {
  it('calcula code_challenge S256 conforme vetor oficial RFC 7636', async () => {
    // Vetor RFC 7636 Apêndice B
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    const expectedChallenge = 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM';
    expect(await deriveCodeChallengeS256(verifier)).toBe(expectedChallenge);
  });

  it('monta URL de autenticação PKCE e troca code por API Key no OpenRouter', async () => {
    const authUrl = buildOpenRouterAuthUrl('https://ext.chromiumapp.org/openrouter', 'CHALLENGE');
    expect(authUrl).toContain('https://openrouter.ai/auth?');
    expect(authUrl).toContain('code_challenge=CHALLENGE');
    expect(authUrl).toContain('code_challenge_method=S256');

    const mockFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ key: 'sk-or-v1-test123', user_id: 'usr_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const res = await exchangeOpenRouterCode('auth_code_1', 'verifier_1', mockFetch as unknown as typeof fetch);
    expect(res).toEqual({ apiKey: 'sk-or-v1-test123', userId: 'usr_1' });
    expect(mockFetch).toHaveBeenCalledWith(
      'https://openrouter.ai/api/v1/auth/keys',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          code: 'auth_code_1',
          code_verifier: 'verifier_1',
          code_challenge_method: 'S256',
        }),
      })
    );
  });

  it('monta URL e valida state/token no callback Google OAuth 2.0', () => {
    const url = buildGoogleOAuthUrl('client-123.apps.googleusercontent.com', 'https://ext.chromiumapp.org/google-gemini', 'st_abc');
    expect(url).toContain('accounts.google.com/o/oauth2/v2/auth');
    expect(url).toContain('generative-language');

    const parsed = parseGoogleImplicitCallback(
      'https://ext.chromiumapp.org/google-gemini#access_token=ya29.test&expires_in=3600&state=st_abc',
      'st_abc',
      1_000_000
    );
    expect(parsed.accessToken).toBe('ya29.test');
    expect(parsed.expiresAt).toBe(1_000_000 + 3540 * 1000);

    expect(() =>
      parseGoogleImplicitCallback(
        'https://ext.chromiumapp.org/google-gemini#access_token=ya29.test&state=wrong',
        'st_abc'
      )
    ).toThrow(/state/i);
  });
});
