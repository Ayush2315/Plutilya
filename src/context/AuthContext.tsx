import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { Platform } from 'react-native';
import * as Linking from 'expo-linking';
import {
  getAuthSessionState,
  GOOGLE_CLIENT_ID_KEY,
  isUsernameAvailable as isLocalUsernameAvailable,
  listAllUsers,
  loginWithEmail as loginLocalWithEmail,
  registerWithEmail as registerLocalWithEmail,
  resolveEmailForLogin,
  setActiveUserSession,
  setGuestMode,
  updateUserProfile,
  upsertGoogleUser,
  upsertVerifiedCloudUser,
  type UserAccount,
} from '../db/authRepo';
import { setSetting } from '../db/settingsRepo';
import {
  fetchSupabaseOAuthUser,
  parseOAuthCallbackUrl,
  startGoogleOAuth,
} from '../services/googleAuth';
import {
  getSupabaseConfig,
  isRemoteUsernameAvailable,
  pushProfileChangesToCloud,
  resendCloudConfirmation,
  saveCloudTokens,
  scheduleBackgroundSync,
  setActiveSyncUser,
  signInCloudAuth,
  signOutCloudAccount,
  signUpCloudAuth,
} from '../services/supabaseSync';
import { validateEmail, validatePassword, validateUsername } from '../utils/authValidation';

export type SignUpResult =
  | { status: 'signed_in'; user: UserAccount }
  | { status: 'needs_confirmation'; email: string };

interface AuthContextValue {
  ready: boolean;
  user: UserAccount | null;
  isGuest: boolean;
  accounts: UserAccount[];
  googleClientId: string | null;
  needsAuthGate: boolean;
  checkUsernameAvailable: (username: string) => Promise<{
    valid: boolean;
    available: boolean;
    normalized: string;
    message: string;
  }>;
  signUpWithEmail: (params: {
    email: string;
    password: string;
    confirmPassword: string;
    username: string;
    displayName?: string;
    phoneNumber?: string | null;
    paymentQrUri?: string | null;
  }) => Promise<SignUpResult>;
  signInWithEmail: (identifier: string, password: string) => Promise<UserAccount>;
  resendConfirmation: (email: string) => Promise<void>;
  signInWithGoogleOAuth: () => Promise<
    | { status: 'signed_in'; user: UserAccount; isNewUser: boolean }
    | { status: 'needs_config'; reason?: string }
    | { status: 'cancelled' }
  >;
  continueAsGuest: () => Promise<void>;
  updateProfile: (updates: {
    username?: string;
    displayName?: string;
    phoneNumber?: string | null;
    paymentQrUri?: string | null;
    avatarUrl?: string | null;
    bio?: string | null;
    isPublic?: boolean;
  }) => Promise<UserAccount>;
  saveGoogleClientId: (clientId: string) => Promise<void>;
  signOut: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [user, setUser] = useState<UserAccount | null>(null);
  const [isGuest, setIsGuest] = useState(false);
  const [accounts, setAccounts] = useState<UserAccount[]>([]);
  const [googleClientId, setGoogleClientId] = useState<string | null>(null);
  const [sbUrlCached, setSbUrlCached] = useState<string | null>(null);
  const [sbKeyCached, setSbKeyCached] = useState<string | null>(null);
  const [sbGoogleEnabled, setSbGoogleEnabled] = useState<boolean | null>(null);

  const refreshAccounts = useCallback(async () => {
    const [session, all, sbCfg] = await Promise.all([
      getAuthSessionState(),
      listAllUsers(),
      getSupabaseConfig(),
    ]);
    setUser(session.user);
    setActiveSyncUser(session.user);
    setIsGuest(session.isGuest);
    setGoogleClientId(session.googleClientId);
    setSbUrlCached(sbCfg.url);
    setSbKeyCached(sbCfg.anonKey);
    setAccounts(all);
    setReady(true);

    if (sbCfg.url && sbCfg.anonKey) {
      fetch(`${sbCfg.url}/auth/v1/settings`, {
        headers: { apikey: sbCfg.anonKey },
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((json: { external?: { google?: boolean } } | null) => {
          if (json && typeof json.external?.google === 'boolean') {
            setSbGoogleEnabled(json.external.google);
          }
        })
        .catch(() => {});
    }
  }, []);

  useEffect(() => {
    const consumeOAuthUrl = async (rawUrl: string) => {
      if (!rawUrl || !rawUrl.includes('access_token=')) return;
      const parsed = parseOAuthCallbackUrl(rawUrl);
      const sbCfg = await getSupabaseConfig();
      if (!parsed.accessToken || !sbCfg.url || !sbCfg.anonKey) return;
      try {
        const prof = await fetchSupabaseOAuthUser(
          sbCfg.url,
          sbCfg.anonKey,
          parsed.accessToken,
          parsed.refreshToken,
        );
        if (prof.supabaseUserId) {
          await saveCloudTokens(
            parsed.accessToken,
            prof.supabaseUserId,
            parsed.refreshToken,
          );
        }
        const upserted = await upsertGoogleUser({
          email: prof.email,
          googleSub: prof.googleSub,
          displayName: prof.displayName,
          avatarUrl: prof.avatarUrl,
        });
        if (prof.supabaseUserId) {
          await pushProfileChangesToCloud({
            ...upserted.user,
            cloud_user_id: prof.supabaseUserId,
          }).catch(() => {});
          scheduleBackgroundSync(
            { ...upserted.user, cloud_user_id: prof.supabaseUserId },
            400,
          );
        }
      } catch {
        // Fall through cleanly
      }
    };

    // Handle OAuth / email-confirm redirect URL on Web & Native deep links
    const bootstrap = async () => {
      if (
        Platform.OS === 'web' &&
        typeof window !== 'undefined' &&
        window.location.hash.includes('access_token=')
      ) {
        await consumeOAuthUrl(window.location.href);
        window.history.replaceState(
          null,
          '',
          window.location.pathname + window.location.search,
        );
      } else if (Platform.OS !== 'web') {
        const initialUrl = await Linking.getInitialURL().catch(() => null);
        if (initialUrl) {
          await consumeOAuthUrl(initialUrl);
        }
      }
      await refreshAccounts();
    };
    void bootstrap();

    if (Platform.OS !== 'web') {
      const sub = Linking.addEventListener('url', ({ url }) => {
        void consumeOAuthUrl(url).then(() => refreshAccounts());
      });
      return () => sub.remove();
    }
    return undefined;
  }, [refreshAccounts]);

  const checkUsernameAvailable = useCallback(
    async (raw: string) => {
      const check = validateUsername(raw);
      if (!check.valid) {
        return {
          valid: false,
          available: false,
          normalized: check.normalized,
          message: check.error ?? 'Invalid username',
        };
      }
      const [localOk, remoteOk] = await Promise.all([
        isLocalUsernameAvailable(check.normalized, user?.id),
        isRemoteUsernameAvailable(check.normalized, user?.cloud_user_id),
      ]);
      const avail = localOk && remoteOk;
      return {
        valid: true,
        available: avail,
        normalized: check.normalized,
        message: avail
          ? `@${check.normalized} is available`
          : `@${check.normalized} is already taken`,
      };
    },
    [user?.cloud_user_id, user?.id],
  );

  const signUpWithEmail = useCallback(
    async (params: {
      email: string;
      password: string;
      confirmPassword: string;
      username: string;
      displayName?: string;
      phoneNumber?: string | null;
      paymentQrUri?: string | null;
    }): Promise<SignUpResult> => {
      const emailCheck = validateEmail(params.email);
      if (!emailCheck.valid) throw new Error(emailCheck.error);
      const passCheck = validatePassword(params.password);
      if (!passCheck.valid) throw new Error(passCheck.error);
      if (params.password !== params.confirmPassword) {
        throw new Error('Passwords do not match.');
      }

      const uCheck = await checkUsernameAvailable(params.username);
      if (!uCheck.valid || !uCheck.available) {
        throw new Error(uCheck.message);
      }

      const sbCfg = await getSupabaseConfig();
      if (sbCfg.url && sbCfg.anonKey) {
        const cloudRes = await signUpCloudAuth({
          email: emailCheck.normalized,
          password: params.password,
          username: uCheck.normalized,
          displayName: params.displayName,
          phoneNumber: params.phoneNumber,
        });

        const localAcc = await registerLocalWithEmail({
          email: emailCheck.normalized,
          password: params.password,
          username: uCheck.normalized,
          displayName: params.displayName,
          phoneNumber: params.phoneNumber,
          paymentQrUri: params.paymentQrUri,
          emailVerified: !cloudRes.needsEmailConfirmation,
          cloudUserId: cloudRes.cloudUserId,
          activateSession: !cloudRes.needsEmailConfirmation,
        });

        if (cloudRes.needsEmailConfirmation) {
          await refreshAccounts();
          return { status: 'needs_confirmation', email: emailCheck.normalized };
        }

        await pushProfileChangesToCloud(localAcc);
        await refreshAccounts();
        scheduleBackgroundSync(localAcc, 400);
        return { status: 'signed_in', user: localAcc };
      }

      const created = await registerLocalWithEmail({
        email: emailCheck.normalized,
        password: params.password,
        username: uCheck.normalized,
        displayName: params.displayName,
        phoneNumber: params.phoneNumber,
        paymentQrUri: params.paymentQrUri,
      });
      await refreshAccounts();
      return { status: 'signed_in', user: created };
    },
    [checkUsernameAvailable, refreshAccounts],
  );

  const signInWithEmail = useCallback(
    async (identifier: string, password: string) => {
      if (!identifier.trim()) throw new Error('Enter your email or @username.');
      if (!password) throw new Error('Enter your password.');

      const sbCfg = await getSupabaseConfig();
      if (sbCfg.url && sbCfg.anonKey) {
        const email = await resolveEmailForLogin(identifier);
        const cloud = await signInCloudAuth({ email, password });
        const acc = await upsertVerifiedCloudUser({
          email: cloud.email,
          username: cloud.username,
          displayName: cloud.displayName,
          phoneNumber: cloud.phoneNumber,
          paymentQrUri: cloud.paymentQrUri,
          avatarUrl: cloud.avatarUrl,
          bio: cloud.bio,
          isPublic: cloud.isPublic,
          cloudUserId: cloud.cloudUserId,
          passwordForLocalShadow: password,
          authProvider: 'email',
        });
        await refreshAccounts();
        scheduleBackgroundSync(acc, 400);
        return acc;
      }

      const loggedIn = await loginLocalWithEmail(identifier, password);
      await refreshAccounts();
      return loggedIn;
    },
    [refreshAccounts],
  );

  const resendConfirmation = useCallback(async (email: string) => {
    await resendCloudConfirmation(email);
  }, []);

  const signInWithGoogleOAuth = useCallback(async () => {
    // IMPORTANT: Call startGoogleOAuth synchronously BEFORE any await so browsers
    // preserve the click user-gesture and do not block the Google OAuth popup.
    const res = await startGoogleOAuth({
      googleClientId,
      supabaseUrl: sbUrlCached,
      supabaseAnonKey: sbKeyCached,
      supabaseGoogleEnabled: sbGoogleEnabled,
    });
    if (res.status === 'needs_config') {
      return { status: 'needs_config' as const, reason: res.reason };
    }
    if (res.status === 'cancelled' || res.status === 'redirecting') {
      return { status: 'cancelled' as const };
    }
    if (res.status === 'error') {
      throw new Error(res.message);
    }

    if (res.profile.supabaseAccessToken && res.profile.supabaseUserId) {
      await saveCloudTokens(
        res.profile.supabaseAccessToken,
        res.profile.supabaseUserId,
        res.profile.supabaseRefreshToken,
      );
    }

    const upserted = await upsertGoogleUser({
      email: res.profile.email,
      googleSub: res.profile.googleSub,
      displayName: res.profile.displayName,
      avatarUrl: res.profile.avatarUrl,
    });

    if (res.profile.supabaseAccessToken && res.profile.supabaseUserId) {
      await pushProfileChangesToCloud({
        ...upserted.user,
        cloud_user_id: res.profile.supabaseUserId,
      });
      scheduleBackgroundSync(
        { ...upserted.user, cloud_user_id: res.profile.supabaseUserId },
        400,
      );
    }

    await refreshAccounts();
    return {
      status: 'signed_in' as const,
      user: upserted.user,
      isNewUser: upserted.isNewUser,
    };
  }, [googleClientId, refreshAccounts, sbGoogleEnabled, sbKeyCached, sbUrlCached]);

  const continueAsGuest = useCallback(async () => {
    await setGuestMode(true);
    await refreshAccounts();
  }, [refreshAccounts]);

  const updateProfile = useCallback(
    async (updates: {
      username?: string;
      displayName?: string;
      phoneNumber?: string | null;
      paymentQrUri?: string | null;
      avatarUrl?: string | null;
      bio?: string | null;
      isPublic?: boolean;
    }) => {
      if (!user) throw new Error('No active account.');
      if (updates.username !== undefined) {
        const uCheck = await checkUsernameAvailable(updates.username);
        if (!uCheck.valid || !uCheck.available) {
          throw new Error(uCheck.message);
        }
      }
      const updated = await updateUserProfile(user.id, updates);
      await pushProfileChangesToCloud(updated).catch(() => {});
      await refreshAccounts();
      return updated;
    },
    [checkUsernameAvailable, refreshAccounts, user],
  );

  const saveGoogleClientId = useCallback(async (clientId: string) => {
    const trimmed = clientId.trim();
    await setSetting(GOOGLE_CLIENT_ID_KEY, trimmed);
    setGoogleClientId(trimmed || null);
  }, []);

  const signOut = useCallback(async () => {
    await setActiveUserSession(null);
    await setGuestMode(false);
    await signOutCloudAccount();
    await refreshAccounts();
  }, [refreshAccounts]);

  const needsAuthGate = ready && !user && !isGuest;

  const value = useMemo<AuthContextValue>(
    () => ({
      ready,
      user,
      isGuest,
      accounts,
      googleClientId,
      needsAuthGate,
      checkUsernameAvailable,
      signUpWithEmail,
      signInWithEmail,
      resendConfirmation,
      signInWithGoogleOAuth,
      continueAsGuest,
      updateProfile,
      saveGoogleClientId,
      signOut,
      refreshAccounts,
    }),
    [
      ready,
      user,
      isGuest,
      accounts,
      googleClientId,
      needsAuthGate,
      checkUsernameAvailable,
      signUpWithEmail,
      signInWithEmail,
      resendConfirmation,
      signInWithGoogleOAuth,
      continueAsGuest,
      updateProfile,
      saveGoogleClientId,
      signOut,
      refreshAccounts,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
