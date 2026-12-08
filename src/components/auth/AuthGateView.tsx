import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Linking,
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
  Download,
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
import type { AppTheme } from '../../theme/theme';
import { validateUsername } from '../../utils/authValidation';
import { PLUTILYA_APK_URL } from '../../constants/appLinks';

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
  onDone?: () => void;
  allowBack?: boolean;
}

export function AuthGateView({ onDone, allowBack = false }: AuthGateViewProps) {
  const { theme, isDark, toggleTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const {
    user,
    accounts,
    googleClientId,
    checkUsernameAvailable,
    signUpWithEmail,
    signInWithEmail,
    resendConfirmation,
    signInWithGoogleOAuth,
    continueAsGuest,
    updateProfile,
    saveGoogleClientId,
  } = useAuth();

  const [mode, setMode] = useState<'signup' | 'signin'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [paymentQrUri, setPaymentQrUri] = useState<string | null>(null);
  const [checkedUsername, setCheckedUsername] = useState<{
    input: string;
    available: boolean;
    message: string;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [infoMsg, setInfoMsg] = useState<string | null>(null);

  // Email verification pending view
  const [pendingConfirmEmail, setPendingConfirmEmail] = useState<string | null>(null);

  // Real Google OAuth config sheet (only shown if neither Google Client ID nor Supabase Google provider is configured)
  const [googleConfigOpen, setGoogleConfigOpen] = useState(false);
  const [googleConfigReason, setGoogleConfigReason] = useState<string | null>(null);
  const [googleClientIdEdit, setGClientIdDraft] = useState<string | null>(null);
  const gClientIdDraft = googleClientIdEdit ?? googleClientId ?? '';

  // Post-OAuth username claim step for new Google accounts
  const [claimUserId, setClaimUserId] = useState<number | null>(null);
  const [claimUsername, setClaimUsername] = useState('');

  const candidate = mode === 'signup' ? username.trim() : '';
  const syntax = validateUsername(candidate);
  const availability = checkedUsername?.input === candidate ? checkedUsername : null;
  const usernameStatus = !candidate ? 'idle'
    : !syntax.valid ? 'invalid'
    : !availability ? 'idle'
    : availability.available ? 'available' : 'taken';
  const usernameMsg = !candidate ? '' : syntax.error ?? availability?.message ?? '';

  useEffect(() => {
    if (!candidate || !syntax.valid) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void checkUsernameAvailable(candidate).then((res) => {
        if (cancelled) return;
        setCheckedUsername({ input: candidate, available: res.available, message: res.message });
      }).catch(() => {});
    }, 220);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [candidate, syntax.valid, checkUsernameAvailable]);

  const handleEmailSubmit = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      if (mode === 'signup') {
        const res = await signUpWithEmail({
          email,
          password,
          confirmPassword,
          username,
          displayName,
          phoneNumber,
          paymentQrUri,
        });
        if (res.status === 'needs_confirmation') {
          setPendingConfirmEmail(res.email);
          setPassword('');
          setConfirmPassword('');
          return;
        }
        onDone?.();
      } else {
        await signInWithEmail(email, password);
        onDone?.();
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Authentication failed.';
      if (msg === 'EMAIL_NOT_CONFIRMED') {
        const cleanEmail = email.includes('@') ? email.trim().toLowerCase() : null;
        if (cleanEmail) {
          setPendingConfirmEmail(cleanEmail);
        } else {
          setErrorMsg('Please confirm your email via the link in your inbox before signing in.');
        }
      } else {
        setErrorMsg(msg);
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGooglePress = async () => {
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      const res = await signInWithGoogleOAuth();
      if (res.status === 'needs_config') {
        setGoogleConfigReason(
          res.reason ||
            'Enable Google in Supabase Auth (Authentication -> Providers -> Google) or provide a Google Web Client ID.',
        );
        setGoogleConfigOpen(true);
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

  const handleSaveClientIdAndLaunch = async () => {
    setErrorMsg(null);
    if (!gClientIdDraft.trim()) {
      setErrorMsg('Paste a valid Google Web Client ID first.');
      return;
    }
    setBusy(true);
    try {
      await saveGoogleClientId(gClientIdDraft);
      setGoogleConfigOpen(false);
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

  const handleResendEmail = async () => {
    if (!pendingConfirmEmail) return;
    setErrorMsg(null);
    setInfoMsg(null);
    setBusy(true);
    try {
      await resendConfirmation(pendingConfirmEmail);
      setInfoMsg(`Confirmation link resent to ${pendingConfirmEmail}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to resend email.');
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

  const verifiedAccounts = accounts.filter((a) => (a.email_verified ?? 1) === 1);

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
                <Text style={styles.brandSub}>{'// ACCOUNTS & LEDGER'}</Text>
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
          {pendingConfirmEmail ? (
            <>
              <View style={styles.heroBadge}>
                <Mail size={13} color={theme.yellow} />
                <Text style={styles.heroBadgeText}>VERIFY EMAIL</Text>
              </View>
              <Text style={styles.title}>Check your inbox</Text>
              <Text style={styles.subtitle}>
                We sent a confirmation link to{' '}
                <Text style={{ color: theme.textPrimary, fontWeight: '800' }}>
                  {pendingConfirmEmail}
                </Text>
                . Click the link to confirm ownership of this email & @username, then sign in with your password.
              </Text>

              {infoMsg ? <Text style={styles.infoBanner}>{infoMsg}</Text> : null}
              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={() => {
                  setMode('signin');
                  setEmail(pendingConfirmEmail);
                  setPendingConfirmEmail(null);
                  setErrorMsg(null);
                  setInfoMsg('Enter your password once your email is confirmed.');
                }}
              >
                <Text style={styles.primaryBtnText}>I Confirmed · Go to Sign In</Text>
                <ArrowRight size={16} color={theme.yellowInk} />
              </TouchableOpacity>

              <TouchableOpacity
                style={styles.secondaryBtn}
                onPress={handleResendEmail}
                disabled={busy}
              >
                <Text style={styles.secondaryBtnText}>
                  {busy ? 'Sending...' : 'Resend Confirmation Email'}
                </Text>
              </TouchableOpacity>
            </>
          ) : claimUserId !== null ? (
            <>
              <View style={styles.heroBadge}>
                <Sparkles size={13} color={theme.yellow} />
                <Text style={styles.heroBadgeText}>GOOGLE VERIFIED</Text>
              </View>
              <Text style={styles.title}>Claim your @username</Text>
              <Text style={styles.subtitle}>
                Pick the unique handle your squad sees on splits and profiles.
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
          ) : googleConfigOpen ? (
            <>
              <View style={styles.sheetHead}>
                <View style={styles.heroBadge}>
                  <GoogleLogo size={14} />
                  <Text style={styles.heroBadgeText}>GOOGLE OAUTH SETUP</Text>
                </View>
                <TouchableOpacity
                  style={styles.closeIconBtn}
                  onPress={() => {
                    setGoogleConfigOpen(false);
                    setErrorMsg(null);
                  }}
                >
                  <X size={16} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={styles.title}>Connect Real Google Sign-In</Text>
              <Text style={styles.subtitle}>
                {googleConfigReason ||
                  'Plutilya only allows verified Google OAuth sessions (no passwordless bypass).'}
              </Text>

              <Text style={styles.fieldLabel}>GOOGLE WEB CLIENT ID</Text>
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

              {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

              <TouchableOpacity
                style={styles.primaryBtn}
                onPress={handleSaveClientIdAndLaunch}
                disabled={busy}
              >
                {busy ? (
                  <ActivityIndicator color={theme.yellowInk} />
                ) : (
                  <>
                    <GoogleLogo size={16} />
                    <Text style={styles.primaryBtnText}>
                      Save Client ID & Launch Google OAuth
                    </Text>
                  </>
                )}
              </TouchableOpacity>
            </>
          ) : (
            <>
              <View style={styles.heroBadge}>
                <Sparkles size={13} color={theme.yellow} />
                <Text style={styles.heroBadgeText}>PLUTILYA ACCOUNT</Text>
              </View>
              <Text style={styles.title}>
                {mode === 'signup' ? 'Create your account' : 'Sign in to Plutilya'}
              </Text>
              <Text style={styles.subtitle}>
                Verified Google OAuth or Email + Password with a globally unique @username.
              </Text>

              {/* Option 1: Real Google OAuth */}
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
                <Text style={styles.dividerText}>OR WITH EMAIL & PASSWORD</Text>
                <View style={styles.dividerLine} />
              </View>

              {/* Option 2: Email + Password (Sign Up / Sign In) */}
              <View style={styles.segment}>
                <TouchableOpacity
                  style={[styles.segBtn, mode === 'signup' && styles.segBtnActive]}
                  onPress={() => {
                    setMode('signup');
                    setErrorMsg(null);
                    setInfoMsg(null);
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
                    setInfoMsg(null);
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
                {mode === 'signup' ? 'EMAIL ADDRESS' : 'EMAIL OR @USERNAME'}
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

              {mode === 'signup' ? (
                <>
                  <Text style={styles.fieldLabel}>CONFIRM PASSWORD</Text>
                  <View style={styles.inputWrap}>
                    <KeyRound size={16} color={theme.textMuted} />
                    <TextInput
                      style={styles.input}
                      value={confirmPassword}
                      onChangeText={setConfirmPassword}
                      placeholder="Re-enter your password"
                      placeholderTextColor={theme.textMuted}
                      secureTextEntry={!showPass}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                  </View>
                </>
              ) : null}

              {infoMsg ? <Text style={styles.infoBanner}>{infoMsg}</Text> : null}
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

              {verifiedAccounts.length > 0 ? (
                <View style={styles.savedAccountsBox}>
                  <Text style={styles.savedTitle}>
                    RECENT ACCOUNTS (PASSWORD REQUIRED)
                  </Text>
                  <View style={styles.savedRow}>
                    {verifiedAccounts.map((acc) => {
                      const active = user?.id === acc.id;
                      return (
                        <TouchableOpacity
                          key={acc.id}
                          style={[
                            styles.accountChip,
                            active && styles.accountChipActive,
                          ]}
                          onPress={() => {
                            if (acc.auth_provider === 'google') {
                              void handleGooglePress();
                              return;
                            }
                            setMode('signin');
                            setEmail(acc.email);
                            setPassword('');
                            setErrorMsg(null);
                            setInfoMsg(`Enter password for @${acc.username} to sign in.`);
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

              {Platform.OS === 'web' ? (
                <TouchableOpacity
                  style={styles.apkDownloadBtn}
                  onPress={() => void Linking.openURL(PLUTILYA_APK_URL)}
                >
                  <Download size={14} color={theme.mintInk} />
                  <Text style={styles.apkDownloadText}>
                    Download Android App (.apk)
                  </Text>
                </TouchableOpacity>
              ) : null}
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
    infoBanner: {
      color: THEME.mint,
      fontSize: 12,
      fontWeight: '700',
      marginTop: 12,
      backgroundColor: THEME.successBg,
      paddingHorizontal: 12,
      paddingVertical: 9,
      borderRadius: 10,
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
    apkDownloadBtn: {
      marginTop: 8,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      paddingVertical: 11,
      borderRadius: 12,
      backgroundColor: THEME.mint,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    apkDownloadText: {
      color: THEME.mintInk,
      fontSize: 12,
      fontWeight: '900',
    },
  });
