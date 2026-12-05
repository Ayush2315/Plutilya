import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  getAuthSessionState,
  GOOGLE_CLIENT_ID_KEY,
  listAllUsers,
  loginWithEmail,
  registerWithEmail,
  setActiveUserSession,
  setGuestMode,
  updateUserProfile,
  upsertGoogleUser,
  type UserAccount,
} from '../db/authRepo';
import { setSetting } from '../db/settingsRepo';
import { startGoogleOAuth } from '../services/googleAuth';

interface AuthContextValue {
  ready: boolean;
  user: UserAccount | null;
  isGuest: boolean;
  accounts: UserAccount[];
  googleClientId: string | null;
  needsAuthGate: boolean;
  signUpWithEmail: (params: {
    email: string;
    password: string;
    username: string;
    displayName?: string;
    phoneNumber?: string | null;
    paymentQrUri?: string | null;
  }) => Promise<UserAccount>;
  signInWithEmail: (identifier: string, password: string) => Promise<UserAccount>;
  signInWithGoogleOAuth: () => Promise<
    | { status: 'signed_in'; user: UserAccount; isNewUser: boolean }
    | { status: 'needs_config' }
    | { status: 'cancelled' }
  >;
  signInWithGoogleProfile: (params: {
    email: string;
    displayName: string;
    preferredUsername?: string;
    googleSub?: string | null;
    avatarUrl?: string | null;
  }) => Promise<{ user: UserAccount; isNewUser: boolean }>;
  continueAsGuest: () => Promise<void>;
  switchAccount: (userId: number) => Promise<void>;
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

  const refreshAccounts = useCallback(async () => {
    const [session, all] = await Promise.all([
      getAuthSessionState(),
      listAllUsers(),
    ]);
    setUser(session.user);
    setIsGuest(session.isGuest);
    setGoogleClientId(session.googleClientId);
    setAccounts(all);
    setReady(true);
  }, []);

  useEffect(() => {
    void refreshAccounts();
  }, [refreshAccounts]);

  const signUpWithEmail = useCallback(
    async (params: {
      email: string;
      password: string;
      username: string;
      displayName?: string;
      phoneNumber?: string | null;
      paymentQrUri?: string | null;
    }) => {
      const created = await registerWithEmail(params);
      await refreshAccounts();
      return created;
    },
    [refreshAccounts],
  );

  const signInWithEmail = useCallback(
    async (identifier: string, password: string) => {
      const loggedIn = await loginWithEmail(identifier, password);
      await refreshAccounts();
      return loggedIn;
    },
    [refreshAccounts],
  );

  const signInWithGoogleProfile = useCallback(
    async (params: {
      email: string;
      displayName: string;
      preferredUsername?: string;
      googleSub?: string | null;
      avatarUrl?: string | null;
    }) => {
      const result = await upsertGoogleUser(params);
      await refreshAccounts();
      return result;
    },
    [refreshAccounts],
  );

  const signInWithGoogleOAuth = useCallback(async () => {
    const res = await startGoogleOAuth(googleClientId);
    if (res.status === 'needs_config') {
      return { status: 'needs_config' as const };
    }
    if (res.status === 'cancelled') {
      return { status: 'cancelled' as const };
    }
    if (res.status === 'error') {
      throw new Error(res.message);
    }
    const upserted = await upsertGoogleUser({
      email: res.profile.email,
      googleSub: res.profile.googleSub,
      displayName: res.profile.displayName,
      avatarUrl: res.profile.avatarUrl,
    });
    await refreshAccounts();
    return {
      status: 'signed_in' as const,
      user: upserted.user,
      isNewUser: upserted.isNewUser,
    };
  }, [googleClientId, refreshAccounts]);

  const continueAsGuest = useCallback(async () => {
    await setGuestMode(true);
    await refreshAccounts();
  }, [refreshAccounts]);

  const switchAccount = useCallback(
    async (userId: number) => {
      await setActiveUserSession(userId);
      await refreshAccounts();
    },
    [refreshAccounts],
  );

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
      const updated = await updateUserProfile(user.id, updates);
      await refreshAccounts();
      return updated;
    },
    [user, refreshAccounts],
  );

  const saveGoogleClientId = useCallback(async (clientId: string) => {
    const trimmed = clientId.trim();
    await setSetting(GOOGLE_CLIENT_ID_KEY, trimmed);
    setGoogleClientId(trimmed || null);
  }, []);

  const signOut = useCallback(async () => {
    await setActiveUserSession(null);
    await setGuestMode(false);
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
      signUpWithEmail,
      signInWithEmail,
      signInWithGoogleOAuth,
      signInWithGoogleProfile,
      continueAsGuest,
      switchAccount,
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
      signUpWithEmail,
      signInWithEmail,
      signInWithGoogleOAuth,
      signInWithGoogleProfile,
      continueAsGuest,
      switchAccount,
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
