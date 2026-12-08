import { useEffect, useMemo, useState } from 'react';
import {
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import {
  Activity,
  Calculator,
  Download,
  LayoutDashboard,
  Plus,
  Receipt,
  ScanLine,
  Search,
  Settings,
  Sparkles,
  Users,
  Utensils,
  ShoppingBag,
  Car,
  X,
} from 'lucide-react-native';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import { getRecentExpenses } from '../../db/expensesRepo';
import { exportExpensesToCsv } from '../../services/csvExport';
import { showNotice } from '../../utils/dialogs';
import {
  formatINR,
  MONO_FONT,
  TABULAR_NUMS,
  type AppTheme,
} from '../../theme/theme';
import type { Expense } from '../../types/models';

export interface CommandItem {
  id: string;
  section: 'Actions' | 'Categories' | 'Recent receipts';
  title: string;
  subtitle: string;
  badgeColor: string;
  iconInk: string;
  icon: React.ReactNode;
  onRun: () => void;
}

interface CommandPaletteProps {
  visible: boolean;
  onClose: () => void;
  onOpenCalculator: () => void;
}

export function CommandPalette({ visible, onClose, onOpenCalculator }: CommandPaletteProps) {
  const router = useRouter();
  const { theme, getCatTheme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width } = useWindowDimensions();
  const showKeys = Platform.OS === 'web' && width >= 700;
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [recent, setRecent] = useState<Expense[]>([]);

  useEffect(() => {
    if (!visible) return;
    getRecentExpenses(6)
      .then(setRecent)
      .catch(() => setRecent([]));
  }, [visible]);

  const allItems = useMemo<CommandItem[]>(() => {
    const food = getCatTheme('food');
    const shop = getCatTheme('shopping');
    const travel = getCatTheme('travel');
    const misc = getCatTheme('miscellaneous');

    const actions: CommandItem[] = [
      {
        id: 'act-add',
        section: 'Actions',
        title: 'Add expense',
        subtitle: 'Enter a bill, scan a receipt, or split with friends',
        badgeColor: theme.yellow,
        iconInk: theme.yellowInk,
        icon: <Plus size={16} color={theme.yellowInk} strokeWidth={2.6} />,
        onRun: () => router.navigate('/(tabs)/add-expense'),
      },
      {
        id: 'act-dash',
        section: 'Actions',
        title: 'Home',
        subtitle: 'Your spending, balances, and recent receipts',
        badgeColor: theme.mint,
        iconInk: theme.mintInk,
        icon: <LayoutDashboard size={16} color={theme.mintInk} strokeWidth={2.4} />,
        onRun: () => router.navigate('/(tabs)/dashboard'),
      },
      {
        id: 'act-squad',
        section: 'Actions',
        title: 'People',
        subtitle: 'Friends, groups, and invitations',
        badgeColor: theme.violet,
        iconInk: '#FAF7F0',
        icon: <Users size={16} color="#FAF7F0" strokeWidth={2.4} />,
        onRun: () => router.navigate('/(tabs)/groups'),
      },
      {
        id: 'act-calculator',
        section: 'Actions',
        title: 'Calculator',
        subtitle: 'Work out a bill total or item price',
        badgeColor: theme.primary,
        iconInk: theme.yellowInk,
        icon: <Calculator size={16} color={theme.yellowInk} strokeWidth={2.2} />,
        onRun: onOpenCalculator,
      },
      {
        id: 'act-activity',
        section: 'Actions',
        title: 'Activity',
        subtitle: 'Open friend requests, invitations, and recent updates',
        badgeColor: theme.mint,
        iconInk: theme.mintInk,
        icon: <Activity size={16} color={theme.mintInk} strokeWidth={2.2} />,
        onRun: () => router.navigate('/(tabs)/activity'),
      },
      {
        id: 'act-sms',
        section: 'Actions',
        title: 'SMS Parser Lab & API Key',
        subtitle: 'Test Indian UPI/bank alerts or set Gemini OCR key',
        badgeColor: travel.color,
        iconInk: travel.iconInk,
        icon: <ScanLine size={16} color={travel.iconInk} strokeWidth={2.4} />,
        onRun: () => router.push('/settings'),
      },
      {
        id: 'act-csv',
        section: 'Actions',
        title: 'Export Expenses to CSV',
        subtitle: 'Download full local ledger spreadsheet instantly',
        badgeColor: theme.mint,
        iconInk: theme.mintInk,
        icon: <Download size={16} color={theme.mintInk} strokeWidth={2.4} />,
        onRun: () => {
          void exportExpensesToCsv().then((res) => {
            if (res.exported && Platform.OS === 'web') {
              showNotice('CSV Exported', res.message);
            } else if (!res.exported) {
              showNotice('Export Notice', res.message);
            }
          });
        },
      },
      {
        id: 'act-settings',
        section: 'Actions',
        title: 'Settings & Preferences',
        subtitle: 'Theme, reminders, receipt scanning, and sync',
        badgeColor: theme.sunsetOrange,
        iconInk: '#FAF7F0',
        icon: <Settings size={16} color="#FAF7F0" strokeWidth={2.4} />,
        onRun: () => router.push('/settings'),
      },
    ];

    const categories: CommandItem[] = [
      {
        id: 'cat-food',
        section: 'Categories',
        title: 'Food & Delivery',
        subtitle: 'Inspect Swiggy, Zomato, Zepto & cafe spends',
        badgeColor: food.color,
        iconInk: food.iconInk,
        icon: <Utensils size={16} color={food.iconInk} strokeWidth={2.4} />,
        onRun: () => router.push('/category/food' as `/category/${string}`),
      },
      {
        id: 'cat-shopping',
        section: 'Categories',
        title: 'Shopping & Lifestyle',
        subtitle: 'Amazon, Flipkart, Blinkit & retail orders',
        badgeColor: shop.color,
        iconInk: shop.iconInk,
        icon: <ShoppingBag size={16} color={shop.iconInk} strokeWidth={2.4} />,
        onRun: () => router.push('/category/shopping' as `/category/${string}`),
      },
      {
        id: 'cat-travel',
        section: 'Categories',
        title: 'Travel & Commute',
        subtitle: 'Uber, Ola, Rapido, Metro & trips',
        badgeColor: travel.color,
        iconInk: travel.iconInk,
        icon: <Car size={16} color={travel.iconInk} strokeWidth={2.4} />,
        onRun: () => router.push('/category/travel' as `/category/${string}`),
      },
      {
        id: 'cat-misc',
        section: 'Categories',
        title: 'Miscellaneous',
        subtitle: 'Utilities, subscriptions & everything else',
        badgeColor: misc.color,
        iconInk: misc.iconInk,
        icon: <Sparkles size={16} color={misc.iconInk} strokeWidth={2.4} />,
        onRun: () => router.push('/category/miscellaneous' as `/category/${string}`),
      },
    ];

    const drops: CommandItem[] = recent.map((exp) => ({
      id: `exp-${exp.id}`,
      section: 'Recent receipts',
      title: `${exp.merchant} · ${formatINR(exp.amount)}`,
      subtitle: `${exp.category.toUpperCase()}${exp.app_name ? ` · ${exp.app_name}` : ''}`,
      badgeColor: theme.coral,
      iconInk: '#FAF7F0',
      icon: <Receipt size={16} color="#FAF7F0" strokeWidth={2.4} />,
      onRun: () => router.push(`/expense/${exp.id}` as `/expense/${string}`),
    }));

    return [...actions, ...categories, ...drops];
  }, [getCatTheme, onOpenCalculator, recent, router, theme]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.title.toLowerCase().includes(q) ||
        item.subtitle.toLowerCase().includes(q) ||
        item.section.toLowerCase().includes(q),
    );
  }, [allItems, query]);

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIdx((i) =>
          filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0,
        );
      } else if (e.key === 'Enter' && e.target instanceof HTMLInputElement && filtered[activeIdx]) {
        e.preventDefault();
        e.stopPropagation();
        const picked = filtered[activeIdx];
        onClose();
        picked.onRun();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [activeIdx, filtered, onClose, visible]);

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
    >
      <TouchableOpacity
        style={styles.overlay}
        activeOpacity={1}
        onPress={onClose}
      >
        <TouchableOpacity
          activeOpacity={1}
          onPress={() => {}}
          style={styles.dialog}
          accessibilityViewIsModal
          role="dialog"
          aria-label="Search Plutilya"
        >
          <View style={styles.searchRow}>
            <Search size={18} color={theme.textSecondary} />
            <TextInput
              style={styles.searchInput}
              accessibilityLabel="Search Plutilya"
              placeholder="Search actions or recent receipts"
              placeholderTextColor={theme.textMuted}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="search"
              value={query}
              onChangeText={(text) => {
                setQuery(text);
                setActiveIdx(0);
              }}
              onSubmitEditing={() => {
                const picked = filtered[activeIdx];
                if (picked) {
                  onClose();
                  picked.onRun();
                }
              }}
              autoFocus
            />
            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Close search" style={styles.escBadge} onPress={onClose}>
              {showKeys ? <Text style={styles.escText}>Esc</Text> : <X size={19} color={theme.textSecondary} />}
            </TouchableOpacity>
          </View>

          <ScrollView
            style={styles.list}
            contentContainerStyle={{ padding: 10 }}
            keyboardShouldPersistTaps="handled"
          >
            {filtered.length === 0 ? (
              <View style={styles.emptyWrap}>
                <Text style={styles.emptyText}>
                  No matches for &ldquo;{query}&rdquo;
                </Text>
              </View>
            ) : (
              filtered.map((item, idx) => {
                const isFirstOfSection =
                  idx === 0 || filtered[idx - 1].section !== item.section;
                const active = idx === activeIdx;
                return (
                  <View key={item.id}>
                    {isFirstOfSection && (
                      <Text style={styles.sectionLabel}>{item.section}</Text>
                    )}
                    <TouchableOpacity
                      accessibilityRole="button"
                      style={[styles.row, active && styles.rowActive]}
                      activeOpacity={0.8}
                      onPress={() => {
                        onClose();
                        item.onRun();
                      }}
                    >
                      <View
                        style={[
                          styles.iconTile,
                          { backgroundColor: item.badgeColor },
                        ]}
                      >
                        {item.icon}
                      </View>
                      <View style={styles.rowBody}>
                        <Text
                          style={[
                            styles.rowTitle,
                            active && styles.rowTitleActive,
                          ]}
                          numberOfLines={1}
                        >
                          {item.title}
                        </Text>
                        <Text
                          style={[
                            styles.rowSub,
                            active && styles.rowSubActive,
                          ]}
                          numberOfLines={1}
                        >
                          {item.subtitle}
                        </Text>
                      </View>
                      {active && showKeys && <Text style={styles.enterHint}>↵</Text>}
                    </TouchableOpacity>
                  </View>
                );
              })
            )}
          </ScrollView>

          {showKeys && <View style={styles.footer}>
            <View style={styles.footerLeft}>
              <View style={styles.keycap}>
                <Text style={styles.keycapText}>↑</Text>
              </View>
              <View style={styles.keycap}>
                <Text style={styles.keycapText}>↓</Text>
              </View>
              <Text style={styles.footerLabel}>navigate</Text>
              <View style={[styles.keycap, { marginLeft: 8 }]}>
                <Text style={styles.keycapText}>Enter</Text>
              </View>
              <Text style={styles.footerLabel}>open</Text>
            </View>
          </View>}
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      backgroundColor: THEME.overlayBg,
      alignItems: 'center',
      paddingTop: 72,
      paddingHorizontal: 16,
    },
    dialog: {
      width: '100%',
      maxWidth: 640,
      backgroundColor: THEME.surface,
      borderRadius: 14,
      maxHeight: '86%',
      borderWidth: 1,
      borderColor: THEME.borderSpecular,
      overflow: 'hidden',
    },
    searchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingHorizontal: 16,
      paddingVertical: 13,
      backgroundColor: THEME.field,
      borderBottomWidth: 1.5,
      borderBottomColor: THEME.border,
    },
    searchInput: {
      flex: 1,
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '600',
      paddingVertical: 2,
    },
    escBadge: {
      backgroundColor: THEME.surfaceElevated,
      borderRadius: 6,
      minHeight: 36,
      minWidth: 42,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    escText: {
      fontFamily: MONO_FONT,
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '800',
    },
    list: { maxHeight: 380 },
    sectionLabel: {
      fontFamily: MONO_FONT,
      color: THEME.textSecondary,
      fontSize: 11,
      fontWeight: '900',
      letterSpacing: 0.5,
      marginTop: 8,
      marginBottom: 6,
      paddingHorizontal: 8,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      paddingHorizontal: 10,
      paddingVertical: 9,
      borderRadius: 8,
      marginBottom: 4,
      minHeight: 46,
      borderWidth: 1,
      borderColor: 'transparent',
    },
    rowActive: {
      backgroundColor: THEME.primaryTint,
      borderColor: THEME.border,
    },
    iconTile: {
      width: 30,
      height: 30,
      borderRadius: 7,
      borderWidth: 1,
      borderColor: THEME.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    rowBody: { flex: 1 },
    rowTitle: { color: THEME.textPrimary, fontSize: 13, fontWeight: '800' },
    rowTitleActive: { color: THEME.textPrimary },
    rowSub: { color: THEME.textMuted, fontSize: 12, marginTop: 1 },
    rowSubActive: { color: THEME.textSecondary, fontWeight: '600' },
    enterHint: {
      ...TABULAR_NUMS,
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '900',
      paddingHorizontal: 4,
    },
    emptyWrap: { paddingVertical: 32, alignItems: 'center' },
    emptyText: { color: THEME.textMuted, fontSize: 13, fontWeight: '600' },
    footer: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 10,
      backgroundColor: THEME.sidebar,
      borderTopWidth: 1.5,
      borderTopColor: THEME.border,
    },
    footerLeft: { flexDirection: 'row', alignItems: 'center', gap: 5 },
    keycap: {
      backgroundColor: THEME.surfaceElevated,
      borderRadius: 5,
      paddingHorizontal: 6,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    keycapText: {
      fontFamily: MONO_FONT,
      color: THEME.textPrimary,
      fontSize: 10,
      fontWeight: '800',
    },
    footerLabel: { color: THEME.textMuted, fontSize: 11 },
  });
