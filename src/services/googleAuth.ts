import { Platform } from 'react-native';

export interface GoogleProfilePayload {
  email: string;
  googleSub: string;
  displayName: string;
  avatarUrl: string | null;
}

export type GoogleOAuthResult =
  | { status: 'success'; profile: GoogleProfilePayload }
  | { status: 'needs_config' }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * Starts a Google OAuth 2.0 popup flow on Web when a Google Web Client ID is configured.
 * Returns `needs_config` when no Client ID is saved yet so the UI can offer quick-connect or setup.
 */
export async function startGoogleOAuth(
  clientId: string | null | undefined,
): Promise<GoogleOAuthResult> {
  const trimmedId = (clientId ?? '').trim();
  if (!trimmedId) {
    return { status: 'needs_config' };
  }

  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return {
      status: 'error',
      message:
        'Native Google OAuth requires a configured deep-link redirect. Use Quick Google Connect or Email on this build.',
    };
  }

  const redirectUri = window.location.origin;
  const state = Math.random().toString(36).slice(2, 12);
  const authUrl =
    'https://accounts.google.com/o/oauth2/v2/auth?' +
    new URLSearchParams({
      client_id: trimmedId,
      redirect_uri: redirectUri,
      response_type: 'token',
      scope: 'openid email profile',
      include_granted_scopes: 'true',
      prompt: 'select_account',
      state,
    }).toString();

  const width = 480;
  const height = 620;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);

  const popup = window.open(
    authUrl,
    'plutilya_google_oauth',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no`,
  );

  if (!popup) {
    return {
      status: 'error',
      message: 'Popup was blocked by the browser. Allow popups and try again.',
    };
  }

  return new Promise<GoogleOAuthResult>((resolve) => {
    let settled = false;
    const finish = (result: GoogleOAuthResult) => {
      if (settled) return;
      settled = true;
      clearInterval(timer);
      try {
        if (!popup.closed) popup.close();
      } catch {
        // ignore close errors
      }
      resolve(result);
    };

    const timer = setInterval(async () => {
      if (popup.closed) {
        finish({ status: 'cancelled' });
        return;
      }

      try {
        if (popup.location.origin === redirectUri && popup.location.hash) {
          const hashParams = new URLSearchParams(popup.location.hash.slice(1));
          const errorParam = hashParams.get('error');
          if (errorParam) {
            finish({ status: 'error', message: `Google sign-in error: ${errorParam}` });
            return;
          }
          const accessToken = hashParams.get('access_token');
          if (accessToken) {
            clearInterval(timer);
            try {
              const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
                headers: { Authorization: `Bearer ${accessToken}` },
              });
              if (!resp.ok) {
                finish({
                  status: 'error',
                  message: `Failed to fetch Google profile (${resp.status}).`,
                });
                return;
              }
              const data = (await resp.json()) as {
                email?: string;
                sub?: string;
                name?: string;
                picture?: string;
              };
              if (!data.email) {
                finish({
                  status: 'error',
                  message: 'Google did not return an email address.',
                });
                return;
              }
              finish({
                status: 'success',
                profile: {
                  email: data.email,
                  googleSub: data.sub ?? '',
                  displayName: data.name ?? data.email.split('@')[0],
                  avatarUrl: data.picture ?? null,
                },
              });
            } catch (err) {
              finish({
                status: 'error',
                message: err instanceof Error ? err.message : 'Google profile lookup failed.',
              });
            }
          }
        }
      } catch {
        // Cross-origin while user is on accounts.google.com — keep polling.
      }
    }, 250);
  });
}
