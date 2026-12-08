import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';

export interface GoogleProfilePayload {
  email: string;
  googleSub: string;
  displayName: string;
  avatarUrl: string | null;
  supabaseAccessToken?: string;
  supabaseRefreshToken?: string;
  supabaseUserId?: string;
}

export type GoogleOAuthResult =
  | { status: 'success'; profile: GoogleProfilePayload }
  | { status: 'needs_config'; reason?: string }
  | { status: 'redirecting' }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/** Parse access_token, refresh_token, or error from a callback URL fragment/query. */
export function parseOAuthCallbackUrl(rawUrl: string): {
  accessToken: string | null;
  refreshToken: string | null;
  error: string | null;
} {
  const hashIdx = rawUrl.indexOf('#');
  const queryIdx = rawUrl.indexOf('?');
  const params = new URLSearchParams();
  if (queryIdx !== -1) {
    const qEnd = hashIdx !== -1 && hashIdx > queryIdx ? hashIdx : rawUrl.length;
    const qp = new URLSearchParams(rawUrl.slice(queryIdx + 1, qEnd));
    qp.forEach((v, k) => params.set(k, v));
  }
  if (hashIdx !== -1) {
    const hp = new URLSearchParams(rawUrl.slice(hashIdx + 1));
    hp.forEach((v, k) => params.set(k, v));
  }
  return {
    accessToken: params.get('access_token'),
    refreshToken: params.get('refresh_token'),
    error: params.get('error_description') || params.get('error'),
  };
}

/** Exchange a Supabase OAuth access_token for the verified user profile. */
export async function fetchSupabaseOAuthUser(
  sbUrl: string,
  sbKey: string,
  accessToken: string,
  refreshToken?: string | null,
): Promise<GoogleProfilePayload> {
  const userResp = await fetch(`${sbUrl}/auth/v1/user`, {
    headers: {
      apikey: sbKey,
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!userResp.ok) {
    throw new Error(`Failed to verify Google session with Supabase (${userResp.status}).`);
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
    supabaseRefreshToken: refreshToken ?? undefined,
    supabaseUserId: userData.id,
  };
}

/**
 * Starts real Google OAuth 2.0 on Web synchronously inside the click gesture
 * (no awaits before window.open so browsers never block the popup).
 * Falls back to same-tab redirect if a popup blocker still blocks popups.
 */
export function startGoogleOAuth(options: {
  googleClientId?: string | null;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  supabaseGoogleEnabled?: boolean | null;
}): Promise<GoogleOAuthResult> {
  const clientId =
    (options.googleClientId ?? '').trim() ||
    (process.env.EXPO_PUBLIC_GOOGLE_CLIENT_ID ?? '').trim();
  const sbUrl = (options.supabaseUrl ?? '').trim();
  const sbKey = (options.supabaseAnonKey ?? '').trim();

  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return runNativeSupabaseGoogleOAuth({
      sbUrl,
      sbKey,
      supabaseGoogleEnabled: options.supabaseGoogleEnabled,
    });
  }

  const redirectUri = window.location.origin;
  const useIsolatedSupabaseFlow = window.crossOriginIsolated && Boolean(sbUrl && sbKey) && options.supabaseGoogleEnabled !== false;

  // Path A: Direct Google Web Client ID
  if (clientId && !useIsolatedSupabaseFlow) {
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

    return runPopupOrRedirect(authUrl, redirectUri, async (accessToken) => {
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
    if (options.supabaseGoogleEnabled === false) {
      return Promise.resolve({
        status: 'needs_config',
        reason:
          'Google Sign-In is disabled in your Supabase Auth settings. Enable Google in Supabase (Authentication -> Providers -> Google) or enter a Google Web Client ID.',
      });
    }

    const authorizeUrl =
      `${sbUrl}/auth/v1/authorize?` +
      new URLSearchParams({
        provider: 'google',
        redirect_to: redirectUri,
      }).toString();

    // COOP isolation retains the SQLite worker but severs a cross-origin popup.
    // The same-tab callback is consumed by AuthContext after the redirect.
    if (useIsolatedSupabaseFlow) {
      window.location.assign(authorizeUrl);
      return Promise.resolve({ status: 'redirecting' });
    }

    return runPopupOrRedirect(
      authorizeUrl,
      redirectUri,
      (accessToken, refreshToken) =>
        fetchSupabaseOAuthUser(sbUrl, sbKey, accessToken, refreshToken),
    );
  }

  return Promise.resolve({
    status: 'needs_config',
    reason: 'Configure a Google Web Client ID or enable Google provider in Supabase Auth.',
  });
}

async function runNativeSupabaseGoogleOAuth(params: {
  sbUrl: string;
  sbKey: string;
  supabaseGoogleEnabled?: boolean | null;
}): Promise<GoogleOAuthResult> {
  if (!params.sbUrl || !params.sbKey) {
    return {
      status: 'needs_config',
      reason: 'Supabase URL and Publishable Key are required for mobile Google Sign-In.',
    };
  }
  if (params.supabaseGoogleEnabled === false) {
    return {
      status: 'needs_config',
      reason:
        'Google Sign-In is disabled in your Supabase Auth settings. Enable Google in Supabase (Authentication -> Providers -> Google).',
    };
  }

  const redirectUri = Linking.createURL('auth-callback');
  const authorizeUrl =
    `${params.sbUrl}/auth/v1/authorize?` +
    new URLSearchParams({
      provider: 'google',
      redirect_to: redirectUri,
    }).toString();

  try {
    const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, redirectUri);
    if (result.type === 'cancel' || result.type === 'dismiss') {
      return { status: 'cancelled' };
    }
    if (result.type !== 'success' || !result.url) {
      return {
        status: 'error',
        message: 'Google Sign-In did not return a session URL.',
      };
    }

    const parsed = parseOAuthCallbackUrl(result.url);
    if (parsed.error) {
      return { status: 'error', message: `Google sign-in error: ${parsed.error}` };
    }
    if (!parsed.accessToken) {
      return {
        status: 'error',
        message:
          'Google sign-in did not return a session. Check the app’s callback URL in Supabase.',
      };
    }

    const profile = await fetchSupabaseOAuthUser(
      params.sbUrl,
      params.sbKey,
      parsed.accessToken,
      parsed.refreshToken,
    );
    return { status: 'success', profile };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Mobile Google sign-in failed.',
    };
  }
}

function runPopupOrRedirect(
  authUrl: string,
  redirectUri: string,
  fetchProfile: (accessToken: string, refreshToken?: string | null) => Promise<GoogleProfilePayload>,
): Promise<GoogleOAuthResult> {
  const width = 480;
  const height = 620;
  const left = Math.max(0, window.screenX + (window.outerWidth - width) / 2);
  const top = Math.max(0, window.screenY + (window.outerHeight - height) / 2);

  // MUST run synchronously before any await so Chrome preserves user-gesture activation
  const popup = window.open(
    authUrl,
    'plutilya_google_oauth',
    `width=${width},height=${height},left=${left},top=${top},menubar=no,toolbar=no,status=no`,
  );

  if (!popup) {
    // Clean fallback for browsers/extensions blocking popups: same-tab OAuth redirect
    window.location.assign(authUrl);
    return Promise.resolve({ status: 'redirecting' });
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
          const refreshToken = hashParams.get('refresh_token');
          if (accessToken) {
            clearInterval(timer);
            try {
              const profile = await fetchProfile(accessToken, refreshToken);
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
