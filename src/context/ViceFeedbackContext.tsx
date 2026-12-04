import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Animated,
  Easing,
  Modal,
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { Trophy, Sparkles, X, CheckCircle2, AlertTriangle } from 'lucide-react-native';
import {
  recordAppCheckinAndEvaluate,
  type SecretAchievement,
} from '../services/achievementsEngine';
import {
  registerDialogHandlers,
  type ConfirmDialogRequest,
} from '../utils/dialogs';
import { useTheme, useThemedStyles } from './ThemeContext';
import type { AppTheme } from '../theme/theme';

interface BannerPayload {
  overline: string;
  title: string;
  quote: string;
  xp?: number;
  kind?: 'trophy' | 'notice' | 'quote';
}

interface ViceFeedbackContextValue {
  unlockVersion: number;
  celebrateSecrets: (secrets: SecretAchievement[]) => void;
  showQuoteBanner: (overline: string, title: string, quote: string) => void;
  triggerViceTap: () => Promise<void>;
}

const ViceFeedbackContext = createContext<ViceFeedbackContextValue>({
  unlockVersion: 0,
  celebrateSecrets: () => {},
  showQuoteBanner: () => {},
  triggerViceTap: async () => {},
});

export function useViceFeedback() {
  return useContext(ViceFeedbackContext);
}

const NATIVE_DRIVER = Platform.OS !== 'web';

export function ViceFeedbackProvider({ children }: { children: ReactNode }) {
  const { theme: THEME } = useTheme();
  const styles = useThemedStyles(createStyles);
  const [unlockVersion, setUnlockVersion] = useState(0);
  const [queue, setQueue] = useState<BannerPayload[]>([]);
  const [active, setActive] = useState<BannerPayload | null>(null);
  const [confirmReq, setConfirmReq] = useState<ConfirmDialogRequest | null>(null);
  const tapCountRef = useRef(0);
  const unlockingTapRef = useRef(false);
  const tapResetRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const slideY = useRef(new Animated.Value(-140)).current;
  const opacity = useRef(new Animated.Value(0)).current;

  const dismiss = useCallback(() => {
    Animated.parallel([
      Animated.timing(slideY, {
        toValue: -140,
        duration: 220,
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.timing(opacity, {
        toValue: 0,
        duration: 180,
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start(() => setActive(null));
  }, [opacity, slideY]);

  useEffect(() => {
    registerDialogHandlers({
      onNotice: (title, message) => {
        setQueue((prev) => [
          ...prev,
          {
            overline: 'VICE CITY LEDGER',
            title,
            quote: message || 'Done.',
            kind: 'notice',
          },
        ]);
      },
      onConfirm: (req) => setConfirmReq(req),
    });
    return () => registerDialogHandlers(null);
  }, []);

  useEffect(() => {
    if (active || queue.length === 0) return;
    const [next, ...rest] = queue;
    setQueue(rest);
    setActive(next);
  }, [active, queue]);

  useEffect(() => {
    if (!active) return;
    slideY.setValue(-140);
    opacity.setValue(0);

    Animated.parallel([
      Animated.spring(slideY, {
        toValue: 0,
        friction: 8,
        tension: 65,
        useNativeDriver: NATIVE_DRIVER,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: 240,
        easing: Easing.out(Easing.ease),
        useNativeDriver: NATIVE_DRIVER,
      }),
    ]).start();

    const ms = active.kind === 'notice' ? 3200 : 4500;
    const timer = setTimeout(() => {
      dismiss();
    }, ms);
    return () => clearTimeout(timer);
  }, [active, dismiss, opacity, slideY]);

  const celebrateSecrets = useCallback((secrets: SecretAchievement[]) => {
    if (secrets.length === 0) return;
    setUnlockVersion((v) => v + 1);
    setQueue((prev) => [
      ...prev,
      ...secrets.map((s) => ({
        overline: 'MISSION PASSED · SECRET TROPHY',
        title: s.title,
        quote: `${s.subtitle} — ${s.quote}`,
        xp: s.xp,
        kind: 'trophy' as const,
      })),
    ]);
  }, []);

  const showQuoteBanner = useCallback(
    (overline: string, title: string, quote: string) => {
      setQueue((prev) => [...prev, { overline, title, quote, kind: 'quote' }]);
    },
    [],
  );

  const triggerViceTap = useCallback(async () => {
    if (unlockingTapRef.current) return;
    tapCountRef.current += 1;
    if (tapResetRef.current) clearTimeout(tapResetRef.current);
    tapResetRef.current = setTimeout(() => {
      tapCountRef.current = 0;
    }, 3000);

    if (tapCountRef.current >= 5) {
      tapCountRef.current = 0;
      unlockingTapRef.current = true;
      try {
        const unlocked = await recordAppCheckinAndEvaluate({
          triggerEasterEgg: true,
        });
        if (unlocked.length > 0) {
          celebrateSecrets(unlocked);
        } else {
          showQuoteBanner(
            'LEONIDA RADIO · EASTER EGG',
            'Say Vice City, baby!',
            '"To new beginnings." — "You and me Lu, we got this." 🌴',
          );
        }
      } catch {
        // never crash
      } finally {
        setTimeout(() => {
          unlockingTapRef.current = false;
        }, 400);
      }
    }
  }, [celebrateSecrets, showQuoteBanner]);

  return (
    <ViceFeedbackContext.Provider
      value={{ unlockVersion, celebrateSecrets, showQuoteBanner, triggerViceTap }}
    >
      <View style={styles.root}>
        {children}

        {active && (
          <Animated.View
            style={[
              styles.bannerWrap,
              { opacity, transform: [{ translateY: slideY }] },
            ]}
          >
            <LinearGradient
              colors={THEME.missionGradient}
              start={{ x: 0, y: 0 }}
              end={{ x: 1, y: 1 }}
              style={styles.bannerCard}
            >
              <View style={styles.iconRing}>
                {active.xp ? (
                  <Trophy size={18} color={THEME.yellowInk} />
                ) : active.kind === 'notice' ? (
                  <CheckCircle2 size={18} color={THEME.yellowInk} />
                ) : (
                  <Sparkles size={18} color={THEME.yellowInk} />
                )}
              </View>
              <View style={styles.bannerBody}>
                <View style={styles.overlineRow}>
                  <Text
                    style={[
                      styles.overline,
                      active.kind === 'notice' && { color: THEME.teal },
                    ]}
                  >
                    {active.kind === 'notice' ? 'VICE CITY LEDGER' : active.overline}
                  </Text>
                  {active.xp ? (
                    <Text style={styles.xpBadge}>+{active.xp} RESPECT</Text>
                  ) : null}
                </View>
                <Text style={styles.bannerTitle}>{active.title}</Text>
                <Text style={styles.bannerQuote} numberOfLines={2}>
                  {active.quote}
                </Text>
              </View>
              <TouchableOpacity onPress={dismiss} style={styles.closeBtn}>
                <X size={15} color={THEME.textSecondary} />
              </TouchableOpacity>
            </LinearGradient>
          </Animated.View>
        )}

        {/* Custom In-App Vice Confirmation Dialog (replaces jarring browser confirm) */}
        <Modal
          visible={confirmReq !== null}
          transparent
          animationType="fade"
          onRequestClose={() => setConfirmReq(null)}
        >
          <View style={styles.confirmOverlay}>
            {confirmReq && (
              <View style={styles.confirmCard}>
                <View style={styles.confirmIconRing}>
                  <AlertTriangle size={22} color={THEME.danger} />
                </View>
                <Text style={styles.confirmTitle}>{confirmReq.title}</Text>
                <Text style={styles.confirmMsg}>{confirmReq.message}</Text>
                <View style={styles.confirmBtns}>
                  <TouchableOpacity
                    style={styles.confirmCancel}
                    onPress={() => setConfirmReq(null)}
                  >
                    <Text style={styles.confirmCancelText}>Cancel</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={styles.confirmOk}
                    onPress={() => {
                      const action = confirmReq.onConfirm;
                      setConfirmReq(null);
                      void action();
                    }}
                  >
                    <Text style={styles.confirmOkText}>
                      {confirmReq.confirmLabel}
                    </Text>
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>
        </Modal>
      </View>
    </ViceFeedbackContext.Provider>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    root: { flex: 1 },
    bannerWrap: {
    position: 'absolute',
    top: 68,
    left: 14,
    right: 14,
    zIndex: 9999,
    pointerEvents: 'box-none',
  },
  bannerCard: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 12,
    padding: 13,
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
    gap: 10,
    elevation: 12,
    maxWidth: 520,
    alignSelf: 'center',
    width: '100%',
  },
  iconRing: {
    width: 38,
    height: 38,
    borderRadius: 10,
    backgroundColor: THEME.yellow,
    borderWidth: 1.5,
    borderColor: '#111111',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerBody: { flex: 1 },
  overlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  overline: {
    color: THEME.gold,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  xpBadge: {
    color: THEME.teal,
    fontSize: 10,
    fontWeight: '800',
  },
  bannerTitle: {
    color: THEME.textPrimary,
    fontSize: 14,
    fontWeight: '800',
    marginTop: 2,
  },
  bannerQuote: {
    color: THEME.textSecondary,
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  closeBtn: { padding: 4 },

  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(10,10,9,0.8)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 20,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: THEME.surface,
    borderRadius: 12,
    padding: 22,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: THEME.borderCrisp,
  },
  confirmIconRing: {
    width: 48,
    height: 48,
    borderRadius: 10,
    backgroundColor: THEME.dangerBg,
    borderWidth: 1.5,
    borderColor: THEME.danger,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  confirmTitle: {
    color: THEME.textPrimary,
    fontSize: 18,
    fontWeight: '800',
    textAlign: 'center',
  },
  confirmMsg: {
    color: THEME.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 6,
    lineHeight: 19,
  },
  confirmBtns: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 20,
    width: '100%',
  },
  confirmCancel: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: THEME.borderStrong,
    alignItems: 'center',
  },
  confirmCancelText: {
    color: THEME.textSecondary,
    fontSize: 14,
    fontWeight: '700',
  },
  confirmOk: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: THEME.danger,
    alignItems: 'center',
  },
  confirmOkText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  });
