import { useCallback, useEffect, useMemo, useState } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Tabs, usePathname, useRouter } from 'expo-router';
import { Activity, Calculator, ChartNoAxesColumnIncreasing, ChevronRight, House, Moon, Plus, ReceiptText, Search, Settings, Sun, Users, WalletCards } from 'lucide-react-native';
import { AvatarBadge } from '../../src/components/ui/AvatarBadge';
import { CalculatorDialog } from '../../src/components/ui/CalculatorDialog';
import { CommandPalette } from '../../src/components/ui/CommandPalette';
import { WORKSPACE_BREAKPOINT } from '../../src/components/ui/LedgerUI';
import { useAuth } from '../../src/context/AuthContext';
import { ExpenseAmountContext, type CalculatorTarget } from '../../src/context/ExpenseAmountContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { getUnreadUrgentCount, onActivityChanged } from '../../src/db/activityRepo';
import { MONO_FONT, type AppTheme } from '../../src/theme/theme';

const destinations = [
  { name: 'dashboard', label: 'Home', route: '/(tabs)/dashboard', Icon: House },
  { name: 'groups', label: 'People', route: '/(tabs)/groups', Icon: Users },
  { name: 'add-expense', label: 'Add', route: '/(tabs)/add-expense', Icon: Plus },
  { name: 'activity', label: 'Activity', route: '/(tabs)/activity', Icon: Activity },
] as const;

export default function TabsLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const { theme, isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const styles = useThemedStyles(createStyles);
  const [searchOpen, setSearchOpen] = useState(false);
  const [calculatorTarget, setCalculatorTarget] = useState<CalculatorTarget | null>(null);
  const [amount, setAmount] = useState<string | null>(null);
  const [itemPrice, setItemPrice] = useState('');
  const [details, setDetails] = useState(false);
  const [itemTransfer, setItemTransfer] = useState(0);
  const [unread, setUnread] = useState(0);
  const activeDestination = destinations.find(({ name }) => pathname === `/${name}`) ??
    destinations[pathname === '/friends' ? 1 : 0];
  const pageTitle = activeDestination.name === 'dashboard' ? 'Overview' : activeDestination.name === 'add-expense' ? 'New expense' : activeDestination.label;
  const openCalculator = useCallback((target: CalculatorTarget = 'bill') => setCalculatorTarget(target), []);
  const closeCalculator = useCallback(() => setCalculatorTarget(null), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);
  const expenseDraft = useMemo(() => ({
    amount, setAmount, itemPrice, setItemPrice, details, setDetails, itemTransfer, openCalculator,
  }), [amount, itemPrice, details, itemTransfer, openCalculator]);

  useEffect(() => {
    let mounted = true;
    const load = () => { void getUnreadUrgentCount().then((count) => { if (mounted) setUnread(count); }).catch(() => {}); };
    load();
    const unsubscribe = onActivityChanged(load);
    return () => { mounted = false; unsubscribe(); };
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (event: KeyboardEvent) => {
      const key = event.key.toLowerCase();
      if (calculatorTarget) return;
      if ((event.ctrlKey || event.metaKey) && key === 'k') {
        event.preventDefault();
        setSearchOpen((open) => !open);
      } else if (!searchOpen && !event.ctrlKey && !event.metaKey && !event.altKey) {
        const target = event.target as HTMLElement | null;
        if (target?.isContentEditable || target?.closest('input,textarea,select')) return;
        if (key === 'n') router.navigate('/(tabs)/add-expense');
        if (key === 'g') router.navigate('/(tabs)/groups');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [calculatorTarget, router, searchOpen]);

  const avatar = (
    <Pressable accessibilityRole="button" accessibilityLabel="Profile and settings" style={styles.headerButton}
      onPress={() => router.push(user ? '/profile/me' : '/auth')}>
      <AvatarBadge name={user?.display_name || user?.username || 'Plutilya'} size={30} />
    </Pressable>
  );
  const utilities = (
    <View style={styles.utilities}>
      <Pressable accessibilityRole="button" accessibilityLabel="Search" style={({ pressed }) => [desktop ? styles.search : styles.headerButton, pressed && styles.current]}
        onPress={() => setSearchOpen(true)}>
        <Search size={18} color={theme.textSecondary} />
        {desktop && <>
          <Text style={styles.searchText}>Search Plutilya</Text>
          <Text style={styles.keycap} accessibilityElementsHidden importantForAccessibility="no">Ctrl K</Text>
        </>}
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Open calculator"
        style={({ pressed }) => [styles.headerButton, styles.calculatorButton, pressed && styles.current]}
        onPress={() => openCalculator()}>
        <Calculator size={19} color={theme.textPrimary} />
      </Pressable>
      {desktop && (
        <Pressable accessibilityRole="button" accessibilityLabel={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
          style={({ pressed }) => [styles.headerButton, pressed && styles.current]} onPress={toggleTheme}>
          {isDark ? <Sun size={19} color={theme.textSecondary} /> : <Moon size={19} color={theme.textSecondary} />}
        </Pressable>
      )}
      {avatar}
    </View>
  );
  const badge = unread > 9 ? '9+' : unread || undefined;

  return (
    <View style={[styles.root, desktop && styles.desktop]}>
      {desktop && (
        <ScrollView style={styles.rail} contentContainerStyle={styles.railContent} showsVerticalScrollIndicator={false}>
          <Pressable accessibilityRole="button" accessibilityLabel="Plutilya home" style={styles.brand}
            onPress={() => router.navigate('/(tabs)/dashboard')}>
            <View style={styles.mark}><WalletCards size={18} color={theme.yellowInk} strokeWidth={2.4} /></View>
            <Text style={styles.brandText}>Plutilya</Text>
          </Pressable>
          <Pressable accessibilityRole="button" accessibilityState={{ selected: activeDestination.name === 'add-expense' }}
            style={({ pressed }) => [styles.railAdd, pressed && styles.pressed]} onPress={() => router.navigate('/(tabs)/add-expense')}>
            <Plus size={19} color={theme.yellowInk} /><Text style={styles.navAddText}>Add expense</Text>
          </Pressable>
          <View style={styles.destinations} role="navigation" aria-label="Workspace">
            {destinations.filter(({ name }) => name !== 'add-expense').map(({ name, label, route, Icon }) => {
              const current = activeDestination.name === name;
              const color = name === 'dashboard' ? theme.primaryGlow : name === 'groups' ? theme.violet : theme.success;
              return (
                <Pressable key={name} accessibilityRole="button" accessibilityState={{ selected: current }}
                  style={({ pressed }) => [styles.destination, current && styles.selected, pressed && styles.current]}
                  onPress={() => router.navigate(route)}>
                  <Icon size={18} color={color} />
                  <Text style={styles.destinationText}>{label}</Text>
                  {name === 'activity' && badge ? <Text style={styles.unread}>{badge}</Text> : null}
                  {current && <ChevronRight size={14} color={theme.textSecondary} />}
                </Pressable>
              );
            })}
            <View style={styles.railDivider} />
            <Pressable accessibilityRole="button" style={({ pressed }) => [styles.destination, pressed && styles.current]}
              onPress={() => router.push('/spending')}>
              <ReceiptText size={18} color={theme.textSecondary} /><Text style={styles.destinationText}>Spending</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={({ pressed }) => [styles.destination, pressed && styles.current]}
              onPress={() => router.push('/insights')}>
              <ChartNoAxesColumnIncreasing size={18} color={theme.textSecondary} /><Text style={styles.destinationText}>Insights</Text>
            </Pressable>
          </View>
          <Pressable accessibilityRole="button" style={({ pressed }) => [styles.destination, styles.railSettings, pressed && styles.current]}
            onPress={() => router.push('/settings')}>
            <Settings size={18} color={theme.textSecondary} /><Text style={styles.destinationText}>Settings</Text>
          </Pressable>
        </ScrollView>
      )}
      <View style={styles.workspace}>
        {desktop && (
          <View style={styles.toolbar}>
            <View style={styles.toolbarInner}>
              <Text style={styles.toolbarTitle}>{pageTitle}</Text>
              {utilities}
            </View>
          </View>
        )}
        <ExpenseAmountContext.Provider value={expenseDraft}>
          <Tabs screenOptions={{
            lazy: true,
            sceneStyle: { backgroundColor: theme.canvas },
            headerShown: !desktop,
            headerTitleStyle: styles.headerTitle,
            headerTintColor: theme.textPrimary,
            headerStyle: { backgroundColor: theme.surface },
            headerShadowVisible: false,
            headerRight: () => utilities,
            tabBarHideOnKeyboard: true,
            tabBarStyle: desktop ? { display: 'none' } : {
              backgroundColor: theme.surface, borderTopColor: theme.border,
              ...(Platform.OS === 'web' ? { height: 63, paddingBottom: 5 } : {}),
            },
            tabBarActiveTintColor: theme.textPrimary,
            tabBarInactiveTintColor: theme.textSecondary,
            tabBarLabelStyle: { fontSize: 11, fontWeight: '700' },
          }}>
            {destinations.map(({ name, label, Icon }) => (
              <Tabs.Screen key={name} name={name} options={{
                title: label,
                tabBarAccessibilityLabel: name === 'activity' && unread > 0 ? `Activity, ${unread} notifications` : label,
                headerTitle: name === 'dashboard' ? 'Plutilya' : name === 'add-expense' ? 'Add expense' : label,
                tabBarBadge: name === 'activity' ? badge : undefined,
                tabBarBadgeStyle: { backgroundColor: theme.primary, color: theme.yellowInk },
                tabBarIcon: ({ color, focused }) => (
                  <View style={[styles.tabIcon, focused && styles.selected, name === 'add-expense' && styles.navAdd]}>
                    <Icon size={19} color={name === 'add-expense' ? theme.yellowInk : color} strokeWidth={2.4} />
                  </View>
                ),
              }} />
            ))}
            <Tabs.Screen name="friends" options={{ title: 'People', href: null }} />
          </Tabs>
        </ExpenseAmountContext.Provider>
      </View>
      {searchOpen && <CommandPalette visible onClose={closeSearch} onOpenCalculator={openCalculator} />}
      <CalculatorDialog target={calculatorTarget} onClose={closeCalculator} onUse={(result, destination) => {
        if (destination === 'item') {
          setItemPrice(result);
          setDetails(true);
          setItemTransfer((current) => current + 1);
        } else {
          setAmount(result);
        }
        closeCalculator();
        if (pathname !== '/add-expense') router.navigate('/(tabs)/add-expense');
      }} />
    </View>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  root: { flex: 1, backgroundColor: theme.canvas },
  desktop: { flexDirection: 'row' },
  workspace: { flex: 1, minWidth: 0 },
  rail: { flexGrow: 0, flexShrink: 0, width: 208, borderRightWidth: 1, borderRightColor: theme.border, backgroundColor: theme.sidebar },
  railContent: { flexGrow: 1, padding: 14, paddingTop: 12 },
  railDivider: { height: StyleSheet.hairlineWidth, backgroundColor: theme.border, marginVertical: 8, marginHorizontal: 8 },
  railAdd: { minHeight: 46, backgroundColor: theme.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, borderRadius: 10, marginTop: 20, marginBottom: 20 },
  railSettings: { marginTop: 'auto' },
  toolbar: { borderBottomWidth: 1, borderBottomColor: theme.border, backgroundColor: theme.surface },
  toolbarInner: { minHeight: 62, width: '100%', paddingHorizontal: 22, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 14 },
  toolbarTitle: { color: theme.textPrimary, fontSize: 14, fontWeight: '700' },
  brand: { minHeight: 40, paddingHorizontal: 5, flexDirection: 'row', alignItems: 'center', gap: 10 },
  mark: { backgroundColor: theme.primary, borderRadius: 10, alignItems: 'center', justifyContent: 'center', width: 34, height: 34 },
  brandText: { color: theme.textPrimary, fontSize: 20, fontWeight: '800', letterSpacing: -0.6 },
  destinations: { gap: 4 },
  utilities: { flexDirection: 'row', alignItems: 'center', gap: 3, paddingRight: 3 },
  search: { width: 230, minHeight: 42, paddingHorizontal: 10, marginRight: 3, flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.field, borderRadius: 10 },
  searchText: { flex: 1, color: theme.textSecondary, fontSize: 13, fontWeight: '600' },
  keycap: { fontFamily: MONO_FONT, color: theme.textSecondary, fontSize: 10, paddingHorizontal: 5, paddingVertical: 3, borderRadius: 5, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface },
  destination: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 45, paddingHorizontal: 10, borderRadius: 9, borderWidth: 1, borderColor: 'transparent' },
  selected: { backgroundColor: theme.primaryTint, borderColor: theme.border },
  current: { backgroundColor: theme.surfaceElevated },
  navAdd: { backgroundColor: theme.primary },
  navAddText: { color: theme.yellowInk, fontSize: 14, fontWeight: '800' },
  destinationText: { flex: 1, color: theme.textPrimary, fontSize: 14, fontWeight: '700' },
  unread: { backgroundColor: theme.primary, color: theme.yellowInk, fontSize: 11, fontWeight: '800', paddingHorizontal: 4, borderRadius: 6 },
  headerButton: { alignItems: 'center', justifyContent: 'center', minWidth: 44, minHeight: 44, borderRadius: 10 },
  calculatorButton: { backgroundColor: theme.primaryTint },
  headerTitle: { fontSize: 17, fontWeight: '800', color: theme.textPrimary },
  tabIcon: { borderRadius: 8, width: 39, height: 29, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.76 },
});
