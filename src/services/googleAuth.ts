import { Platform } from 'react-native';

export interface GoogleProfilePayload {
  email: string;
  googleSub: string;
  displayName: string;
  avatarUrl: string | null;
  supabaseAccessToken?: string;
  supabaseUserId?: string;
}

export type GoogleOAuthResult =
  | { status: 'success'; profile: GoogleProfilePayload }
  | { status: 'needs_config'; reason?: string }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * Starts real Google OAuth 2.0 on Web via either:
 * 1) Direct Google Web Client ID (`accounts.google.com/o/oauth2/v2/auth`), OR
 * 2) Supabase Auth Google provider (`/auth/v1/authorize?provider=google`).
 * Never uses fake or passwordless mock profiles.
 */
export async function startGoogleOAuth(options: {
  googleClientId?: string | null;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
}): Promise<GoogleOAuthResult> {
  const clientId =
    (options.googleClientId ?? '').trim() ||
    (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '').trim();
  const sbUrl = (options.supabaseUrl ?? '').trim();
  const sbKey = (options.supabaseAnonKey ?? '').trim();

  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return {
      status: 'error',
      message:
        'Google OAuth popup is currently supported on Web. Configure deep-link redirect for native builds.',
    };
  }

  const redirectUri = window.location.origin;

  // Path A: Direct Google Web Client ID
  if (clientId) {
    const state = Math.random().toString(36).slice(2, 12);
    const authUrl =
      'https://accounts.google.com/o/oauth2/v2/auth?' +
      new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'token',
        scope: 'openid email profile',
        include_granted_scopes: 'true',
        prompt: 'select_account',
        state,
      }).toString();

    return runPopupOAuth(authUrl, redirectUri, async (accessToken) => {
      const resp = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!resp.ok) {
        throw new Error(`Failed to fetch Google profile (${resp.status}).`);
      }
      const data = (await resp.json()) as {
        email?: string;
        sub?: string;
        name?: string;
        picture?: string;
      };
      if (!data.email) throw new Error('Google did not return an email address.');
      return {
        email: data.email,
        googleSub: data.sub ?? '',
        displayName: data.name ?? data.email.split('@')[0],
        avatarUrl: data.picture ?? null,
      };
    });
  }

  // Path B: Supabase Auth Google Provider
  if (sbUrl && sbKey) {
    try {
      const settingsResp = await fetch(`${sbUrl}/auth/v1/settings`, {
        headers: { apikey: sbKey },
      });
      if (settingsResp.ok) {
        const settingsJson = (await settingsResp.json()) as {
          external?: { google?: boolean };
        };
        if (settingsJson.external?.google === false) {
          return {
            status: 'needs_config',
            reason:
              'Google Sign-In is disabled in your Supabase Auth settings. Enable Google in Supabase (Authentication -> Providers -> Google) or enter a Google Web Client ID.',
          };
        }
      }
    } catch {
      // Proceed to attempt OAuth or catch cleanly
    }

    const authorizeUrl =
      `${sbUrl}/auth/v1/authorize?` +
      new URLSearchParams({
        provider: 'google',
        redirect_to: redirectUri,
      }).toString();

    return runPopupOAuth(authorizeUrl, redirectUri, async (accessToken) => {
      const userResp = await fetch(`${sbUrl}/auth/v1/user`, {
        headers: {
          apikey: sbKey,
          Authorization: `Bearer ${accessToken}`,
        },
      });
      if (!userResp.ok) {
        throw new Error(
          `Failed to verify Google session with Supabase (${userResp.status}).`,
        );
      }
      const userData = (await userResp.json()) as {
        id?: string;
        email?: string;
        user_metadata?: {
          full_name?: string;
          name?: string;
          avatar_url?: string;
          picture?: string;
          sub?: string;
        };
      };
      if (!userData.email || !userData.id) {
        throw new Error('Supabase did not return a verified Google user.');
      }
      return {
        email: userData.email,
        googleSub: userData.user_metadata?.sub ?? userData.id,
        displayName:
          userData.user_metadata?.full_name ||
          userData.user_metadata?.name ||
          userData.email.split('@')[0],
        avatarUrl:
          userData.user_metadata?.avatar_url ||
          userData.user_metadata?.picture ||
          null,
        supabaseAccessToken: accessToken,
        supabaseUserId: userData.id,
      };
    });
  }

  return {
    status: 'needs_config',
    reason: 'Configure a Google Web Client ID or enable Google provider in Supabase Auth.',
  };
}

function runPopupOAuth(
  authUrl: string,
  redirectUri: string,
  fetchProfile: (accessToken: string) => Promise<GoogleProfilePayload>,
): Promise<GoogleOAuthResult> {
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
    return Promise.resolve({
      status: 'error',
      message: 'Popup was blocked by the browser. Allow popups and try again.',
    });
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
          const errorParam =
            hashParams.get('error_description') || hashParams.get('error');
          if (errorParam) {
            finish({ status: 'error', message: `Google sign-in error: ${errorParam}` });
            return;
          }
          const accessToken = hashParams.get('access_token');
          if (accessToken) {
            clearInterval(timer);
            try {
              const profile = await fetchProfile(accessToken);
              finish({ status: 'success', profile });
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
