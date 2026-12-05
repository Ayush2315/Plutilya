import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import Svg, { Path } from 'react-native-svg';
import {
  ArrowLeft,
  ArrowRight,
  AtSign,
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Moon,
  Phone,
  QrCode,
  Sparkles,
  Sun,
  User,
  X,
} from 'lucide-react-native';
import { useAuth } from '../../context/AuthContext';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { isUsernameAvailable } from '../../db/authRepo';
import type { AppTheme } from '../../theme/theme';
import {
  deriveUsernameSuggestion,
  validateUsername,
} from '../../utils/authValidation';

function GoogleLogo({ size = 18 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24">
      <Path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <Path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <Path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <Path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </Svg>
  );
}

interface AuthGateViewProps {
  /** Optional callback when user finishes or dismisses from `/auth` route. */
  onDone?: () => void;
  /** True when opened manually from Settings/Header while already in app. */
  allowBack?: boolean;
}

export function AuthGateView({ onDone, allowBack = false }: AuthGateViewProps) {
  const { theme, isDark, toggleTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    user,
    accounts,
    googleClientId,
    signUpWithEmail,
    signInWithEmail,
    signInWithGoogleOAuth,
    signInWithGoogleProfile,
    continueAsGuest,
    switchAccount,
    updateProfile,
    saveGoogleClientId,
  } = useAuth();

  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [paymentQrUri, setPaymentQrUri] = useState<string | null>(null);
  const [usernameStatus, setUsernameStatus] = useState<
    'idle' | 'available' | 'taken' | 'invalid'
  >('idle');
  const [usernameMsg, setUsernameMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Google Quick-Connect / OAuth setup sheet state
  const [googleSheetOpen, setGoogleSheetOpen] = useState(false);
  const [gEmail, setGEmail] = useState('');
  const [gName, setGName] = useState('');
  const [gUsername, setGUsername] = useState('');
  const [gClientIdDraft, setGClientIdDraft] = useState(googleClientId ?? '');

  // Post-OAuth username claim step for new Google accounts
  const [claimUserId, setClaimUserId] = useState<number | null>(null);
  const [claimUsername, setClaimUsername] = useState('');

  useEffect(() => {
    setGClientIdDraft(googleClientId ?? '');
  }, [googleClientId]);

  useEffect(() => {
    if (mode !== 'signup') {
      setUsernameStatus('idle');
      setUsernameMsg('');
      return;
    }
    const raw = username.trim();
    if (!raw) {
      setUsernameStatus('idle');
      setUsernameMsg('');
      return;
    }
    const check = validateUsername(raw);
    if (!check.valid) {
      setUsernameStatus('invalid');
      setUsernameMsg(check.error ?? 'Invalid username');
      return;
    }
    let cancelled = false;
    void isUsernameAvailable(check.normalized).then((avail) => {
      if (cancelled) return;
      if (avail) {
        setUsernameStatus('available');
        setUsernameMsg(`@${check.normalized} is available`);
      } else {
        setUsernameStatus('taken');
        setUsernameMsg(`@${check.normalized} is already taken`);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [username, mode]);

  const handleEmailSubmit = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      if (mode === 'signup') {
        await signUpWithEmail({
          email,
          password,
          username,
          displayName,
          phoneNumber,
          paymentQrUri,
        });
      } else {
        await signInWithEmail(email, password);
      }
      onDone?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGooglePress = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const res = await signInWithGoogleOAuth();
      if (res.status === 'needs_config') {
        setGoogleSheetOpen(true);
      } else if (res.status === 'signed_in') {
        if (res.isNewUser) {
          setClaimUserId(res.user.id);
          setClaimUsername(res.user.username);
        } else {
          onDone?.();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleQuickSubmit = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      const suggested =
        gUsername.trim() || deriveUsernameSuggestion(gName || gEmail);
      await signInWithGoogleProfile({
        email: gEmail,
        displayName: gName.trim() || gEmail.split('@')[0] || 'Google User',
        preferredUsername: suggested,
      });
      setGoogleSheetOpen(false);
      onDone?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google sign-in failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveClientIdAndLaunch = async () => {
    setErrorMsg(null);
    if (!gClientIdDraft.trim()) {
      setErrorMsg('Paste a valid Google Web Client ID first.');
      return;
    }
    setBusy(true);
    try {
      await saveGoogleClientId(gClientIdDraft);
      setGoogleSheetOpen(false);
      const res = await signInWithGoogleOAuth();
      if (res.status === 'signed_in') {
        if (res.isNewUser) {
          setClaimUserId(res.user.id);
          setClaimUsername(res.user.username);
        } else {
          onDone?.();
        }
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Google OAuth failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleClaimUsername = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await updateProfile({ username: claimUsername });
      setClaimUserId(null);
      onDone?.();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update username.');
    } finally {
      setBusy(false);
    }
  };

  const handleGuest = async () => {
    setBusy(true);
    try {
      await continueAsGuest();
      onDone?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topRow}>
          {allowBack ? (
            <TouchableOpacity style={styles.backBtn} onPress={onDone}>
              <ArrowLeft size={16} color={theme.textPrimary} />
              <Text style={styles.backBtnText}>Back</Text>
            </TouchableOpacity>
          ) : (
            <View style={styles.brandRow}>
              <View style={styles.brandBadge}>
                <Text style={styles.brandBadgeText}>P</Text>
              </View>
              <View>
                <Text style={styles.brandTitle}>PLUTILYA</Text>
                <Text style={styles.brandSub}>// ACCOUNTS & LEDGER</Text>
              </View>
            </View>
          )}

          <TouchableOpacity
            style={styles.themeBtn}
            onPress={toggleTheme}
            accessibilityLabel="Toggle theme"
          >
            {isDark ? (
              <Sun size={14} color={theme.yellow} />
            ) : (
              <Moon size={14} color={theme.textPrimary} />
            )}
            <Text style={styles.themeBtnText}>{isDark ? 'Light' : 'Dark'}</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          {claimUserId !== null ? (
            <>
              <View style={styles.heroBadge}>
                <Sparkles size={13} color={theme.yellow} />
                <Text style={styles.heroBadgeText}>GOOGLE CONNECTED</Text>
              </View>
              <Text style={styles.title}>Claim your @username</Text>
              <Text style={styles.subtitle}>
                Pick the handle your squad sees on splits and leaderboards.
              </Text>

              <Text style={styles.fieldLabel}>USERNAME</Text>
              <View style={styles.inputWrap}>
                <AtSign size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={claimUsername}
                  onChangeText={setClaimUsername}
                  placeholder="vice_legend"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleClaimUsername}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={theme.yellowInk} />
                ) : (
                  <>
                    <Text style={styles.primaryBtnText}>Finish & Enter Plutilya</Text>
                    <ArrowRight size={16} color={theme.yellowInk} />
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : googleSheetOpen ? (
            <>
              <View style={styles.sheetHead}>
                <View style={styles.heroBadge}>
                  <GoogleLogo size={14} />
                  <Text style={styles.heroBadgeText}>GOOGLE ACCOUNT</Text>
                </View>
                <TouchableOpacity
                  style={styles.closeIconBtn}
                  onPress={() => {
                    setGoogleSheetOpen(false);
                    setErrorMsg(null);
                  }}
                >
                  <X size={16} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={styles.title}>Continue with Google</Text>
              <Text style={styles.subtitle}>
                Connect with your Google email & @username right away, or paste a Google Web Client ID for live OAuth popup.
              </Text>

              <Text style={styles.fieldLabel}>GOOGLE EMAIL</Text>
              <View style={styles.inputWrap}>
                <Mail size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={gEmail}
                  onChangeText={(txt) => {
                    setGEmail(txt);
                    if (!gUsername && txt.includes('@')) {
                      setGUsername(deriveUsernameSuggestion(txt));
                    }
                  }}
                  placeholder="you@gmail.com"
                  placeholderTextColor={theme.textMuted}
                  keyboardType="email-address"
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <Text style={styles.fieldLabel}>FULL NAME</Text>
              <View style={styles.inputWrap}>
                <User size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={gName}
                  onChangeText={(txt) => {
                    setGName(txt);
                    if (!gUsername && txt.trim().length >= 3) {
                      setGUsername(deriveUsernameSuggestion(txt));
                    }
                  }}
                  placeholder="Alex Mercer"
                  placeholderTextColor={theme.textMuted}
                />
              </View>

              <Text style={styles.fieldLabel}>USERNAME</Text>
              <View style={styles.inputWrap}>
                <AtSign size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={gUsername}
                  onChangeText={setGUsername}
                  placeholder="alex_mercer"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleGoogleQuickSubmit}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={theme.yellowInk} />
                ) : (
                  <>
                    <GoogleLogo size={16} />
                    <Text style={styles.primaryBtnText}>Connect Google Profile</Text>
                  </>
                )}
              </TouchableOpacity>

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>OR REAL GOOGLE OAUTH</Text>
                <View style={styles.dividerLine} />
              </View>

              <Text style={styles.fieldLabel}>GOOGLE WEB CLIENT ID (OPTIONAL)</Text>
              <View style={styles.inputWrap}>
                <KeyRound size={15} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={gClientIdDraft}
                  onChangeText={setGClientIdDraft}
                  placeholder="123456-abc.apps.googleusercontent.com"
                  placeholderTextColor={theme.textMuted}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={handleSaveClientIdAndLaunch}
                disabled={busy}
              >
                <Text style={styles.secondaryBtnText}>
                  Save Client ID & Launch Google OAuth
                </Text>
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.heroBadge}>
                <Sparkles size={13} color={theme.yellow} />
                <Text style={styles.heroBadgeText}>PLUTILYA ACCOUNT</Text>
              </View>
              <Text style={styles.title}>
                {mode === 'signup' ? 'Claim your handle' : 'Welcome back'}
              </Text>
              <Text style={styles.subtitle}>
                Sign in with Google or Email and pick a unique @username for your ledger & squad splits.
              </Text>

              {/* Option 1: Google Sign-In */}
              <TouchableOpacity
                style={styles.googleBtn}
                onPress={handleGooglePress}
                disabled={busy}
              >
                <GoogleLogo size={18} />
                <Text style={styles.googleBtnText}>Continue with Google</Text>
              </TouchableOpacity>

              <View style={styles.dividerRow}>
                <View style={styles.dividerLine} />
                <Text style={styles.dividerText}>OR WITH EMAIL</Text>
                <View style={styles.dividerLine} />
              </View>

              {/* Option 2: Email + Password (Sign Up / Sign In) */}
              <View style={styles.segment}>
                <TouchableOpacity
                  style={[styles.segBtn, mode === 'signup' && styles.segBtnActive]}
                  onPress={() => {
                    setMode('signup');
                    setErrorMsg(null);
                  }}
                >
                  <Text
                    style={[
                      styles.segText,
                      mode === 'signup' && styles.segTextActive,
                    ]}
                  >
                    Create Account
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.segBtn, mode === 'signin' && styles.segBtnActive]}
                  onPress={() => {
                    setMode('signin');
                    setErrorMsg(null);
                  }}
                >
                  <Text
                    style={[
                      styles.segText,
                      mode === 'signin' && styles.segTextActive,
                    ]}
                  >
                    Sign In
                  </Text>
                </TouchableOpacity>
              </View>

              {mode === 'signup' ? (
                <>
                  <Text style={styles.fieldLabel}>USERNAME</Text>
                  <View style={styles.inputWrap}>
                    <AtSign size={16} color={theme.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={username}
                      onChangeText={setUsername}
                      placeholder="vice_legend"
                      placeholderTextColor={theme.textMuted}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    {usernameStatus === 'available' ? (
                      <Check size={16} color={theme.mint} />
                    ) : null}
                  </View>
                  {usernameMsg ? (
                    <Text
                      style={[
                        styles.helperText,
                        {
                          color:
                            usernameStatus === 'available'
                              ? theme.mint
                              : theme.danger,
                        },
                      ]}
                    >
                      {usernameMsg}
                    </Text>
                  ) : null}

                  <Text style={styles.fieldLabel}>DISPLAY NAME (OPTIONAL)</Text>
                  <View style={styles.inputWrap}>
                    <User size={16} color={theme.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={displayName}
                      onChangeText={setDisplayName}
                      placeholder="Alex Mercer"
                      placeholderTextColor={theme.textMuted}
                    />
                  </View>

                  <Text style={styles.fieldLabel}>PHONE NUMBER (OPTIONAL)</Text>
                  <View style={styles.inputWrap}>
                    <Phone size={16} color={theme.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={phoneNumber}
                      onChangeText={setPhoneNumber}
                      placeholder="+91 98765 43210"
                      placeholderTextColor={theme.textMuted}
                      keyboardType="phone-pad"
                    />
                  </View>

                  <TouchableOpacity
                    style={styles.qrPickRow}
                    onPress={async () => {
                      const ImagePicker = await import('expo-image-picker');
                      const res = await ImagePicker.launchImageLibraryAsync({
                        mediaTypes: ['images'],
                        allowsEditing: true,
                        quality: 0.65,
                        base64: true,
                      });
                      if (!res.canceled && res.assets?.[0]) {
                        const a = res.assets[0];
                        setPaymentQrUri(
                          a.base64
                            ? `data:${a.mimeType || 'image/jpeg'};base64,${a.base64}`
                            : a.uri,
                        );
                      }
                    }}
                  >
                    <QrCode size={15} color={theme.primaryGlow} />
                    <Text style={styles.qrPickText}>
                      {paymentQrUri
                        ? 'Payment QR Attached ✓ (Tap to change)'
                        : 'Upload Payment QR Code (Optional)'}
                    </Text>
                  </TouchableOpacity>
                </>
              ) : null}

              <Text style={styles.fieldLabel}>
                {mode === 'signup' ? 'EMAIL' : 'EMAIL OR @USERNAME'}
              </Text>
              <View style={styles.inputWrap}>
                <Mail size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={email}
                  onChangeText={setEmail}
                  placeholder={
                    mode === 'signup' ? 'you@example.com' : 'you@example.com or @handle'
                  }
                  placeholderTextColor={theme.textMuted}
                  keyboardType={mode === 'signup' ? 'email-address' : 'default'}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>

              <Text style={styles.fieldLabel}>PASSWORD</Text>
              <View style={styles.inputWrap}>
                <KeyRound size={16} color={theme.textMuted} />
                <TextInput
                  style={styles.input}
                  value={password}
                  onChangeText={setPassword}
                  placeholder="Min 6 characters"
                  placeholderTextColor={theme.textMuted}
                  secureTextEntry={!showPass}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
                <TouchableOpacity onPress={() => setShowPass((v) => !v)}>
                  {showPass ? (
                    <EyeOff size={16} color={theme.textMuted} />
                  ) : (
                    <Eye size={16} color={theme.textMuted} />
                  )}
                </TouchableOpacity>
              </View>

              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleEmailSubmit}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={theme.yellowInk} />
                ) : (
                  <>
                    <Text style={styles.primaryBtnText}>
                      {mode === 'signup' ? 'Create Account' : 'Sign In'}
                    </Text>
                    <ArrowRight size={16} color={theme.yellowInk} />
                  </>
                )}
              </TouchableOpacity>

              {accounts.length > 0 ? (
                <View style={styles.savedAccountsBox}>
                  <Text style={styles.savedTitle}>SAVED ACCOUNTS ON DEVICE</Text>
                  <View style={styles.savedRow}>
                    {accounts.map((acc) => {
                      const active = user?.id === acc.id;
                      return (
                        <TouchableOpacity
                          key={acc.id}
                          style={[
                            styles.accountChip,
                            active && styles.accountChipActive,
                          ]}
                          onPress={async () => {
                            await switchAccount(acc.id);
                            onDone?.();
                          }}
                        >
                          <Text
                            style={[
                              styles.accountChipHandle,
                              active && styles.accountChipHandleActive,
                            ]}
                          >
                            @{acc.username}
                          </Text>
                          <Text style={styles.accountChipMeta}>
                            {acc.auth_provider === 'google' ? 'Google' : 'Email'}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                </View>
              ) : null}

              <TouchableOpacity
                style={styles.guestBtn}
                onPress={handleGuest}
                disabled={busy}
              >
                <Text style={styles.guestBtnText}>Continue as Guest</Text>
              </TouchableOpacity>
            </>
          )}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scrollContent: {
      flexGrow: 1,
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 18,
      paddingVertical: 28,
    },
    topRow: {
      width: '100%',
      maxWidth: 460,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 16,
    },
    brandRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    brandBadge: {
      width: 34,
      height: 34,
      borderRadius: 10,
      backgroundColor: THEME.yellow,
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 1.5,
      borderColor: THEME.textPrimary,
    },
    brandBadgeText: {
      color: THEME.yellowInk,
      fontSize: 16,
      fontWeight: '900',
    },
    brandTitle: {
      color: THEME.textPrimary,
      fontSize: 16,
      fontWeight: '900',
      letterSpacing: 0.9,
    },
    brandSub: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.9,
    },
    backBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      backgroundColor: THEME.surface,
      borderWidth: 1.5,
      borderColor: THEME.border,
    },
    backBtnText: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    themeBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderRadius: 10,
      backgroundColor: THEME.surface,
      borderWidth: 1.5,
      borderColor: THEME.border,
    },
    themeBtnText: {
      color: THEME.textPrimary,
      fontSize: 12,
      fontWeight: '800',
    },
    card: {
      width: '100%',
      maxWidth: 460,
      backgroundColor: THEME.surface,
      borderRadius: 20,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
      padding: 22,
    },
    sheetHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    closeIconBtn: {
      width: 32,
      height: 32,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: THEME.field,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    heroBadge: {
      alignSelf: 'flex-start',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 999,
      backgroundColor: THEME.field,
      borderWidth: 1,
      borderColor: THEME.border,
      marginBottom: 10,
    },
    heroBadgeText: {
      color: THEME.textPrimary,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.9,
    },
    title: {
      color: THEME.textPrimary,
      fontSize: 26,
      fontWeight: '900',
      letterSpacing: -0.5,
    },
    subtitle: {
      color: THEME.textSecondary,
      fontSize: 13,
      lineHeight: 19,
      marginTop: 6,
      marginBottom: 18,
    },
    googleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 10,
      height: 48,
      borderRadius: 12,
      backgroundColor: THEME.surfaceElevated,
      borderWidth: 1.5,
      borderColor: THEME.borderStrong,
    },
    googleBtnText: {
      color: THEME.textPrimary,
      fontSize: 14,
      fontWeight: '800',
    },
    dividerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginVertical: 16,
    },
    dividerLine: {
      flex: 1,
      height: 1,
      backgroundColor: THEME.border,
    },
    dividerText: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.8,
    },
    segment: {
      flexDirection: 'row',
      backgroundColor: THEME.field,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: THEME.border,
      padding: 4,
      marginBottom: 14,
    },
    segBtn: {
      flex: 1,
      paddingVertical: 9,
      borderRadius: 9,
      alignItems: 'center',
    },
    segBtnActive: {
      backgroundColor: THEME.yellow,
    },
    segText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '800',
    },
    segTextActive: {
      color: THEME.yellowInk,
      fontWeight: '900',
    },
    fieldLabel: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.9,
      marginBottom: 6,
      marginTop: 8,
    },
    inputWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      backgroundColor: THEME.field,
      borderRadius: 12,
      borderWidth: 1.5,
      borderColor: THEME.border,
      paddingHorizontal: 12,
      height: 46,
    },
    input: {
      flex: 1,
      color: THEME.textPrimary,
      fontSize: 14,
      fontWeight: '600',
    },
    helperText: {
      fontSize: 11,
      fontWeight: '700',
      marginTop: 5,
    },
    errorText: {
      color: THEME.danger,
      fontSize: 12,
      fontWeight: '700',
      marginTop: 12,
      backgroundColor: THEME.dangerBg,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
    },
    primaryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      height: 48,
      borderRadius: 12,
      backgroundColor: THEME.yellow,
      marginTop: 16,
    },
    primaryBtnText: {
      color: THEME.yellowInk,
      fontSize: 14,
      fontWeight: '900',
    },
    secondaryBtn: {
      height: 44,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: THEME.surfaceHighlight,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      marginTop: 12,
    },
    secondaryBtnText: {
      color: THEME.textPrimary,
      fontSize: 13,
      fontWeight: '800',
    },
    savedAccountsBox: {
      marginTop: 18,
      paddingTop: 14,
      borderTopWidth: 1,
      borderTopColor: THEME.border,
    },
    savedTitle: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.9,
      marginBottom: 8,
    },
    savedRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    accountChip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 10,
      backgroundColor: THEME.field,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    accountChipActive: {
      borderColor: THEME.mint,
      backgroundColor: THEME.successBg,
    },
    accountChipHandle: {
      color: THEME.textPrimary,
      fontSize: 12,
      fontWeight: '800',
    },
    accountChipHandleActive: {
      color: THEME.mint,
    },
    accountChipMeta: {
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '700',
    },
    guestBtn: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      marginTop: 12,
    },
    guestBtnText: {
      color: THEME.textSecondary,
      fontSize: 13,
      fontWeight: '700',
      textDecorationLine: 'underline',
    },
    qrPickRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 10,
      paddingHorizontal: 12,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: THEME.field,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    qrPickText: {
      color: THEME.textPrimary,
      fontSize: 12,
      fontWeight: '700',
    },
  });
