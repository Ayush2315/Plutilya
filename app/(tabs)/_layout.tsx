import { useEffect, useState } from 'react';
import {
  Platform,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { Tabs, usePathname, useRouter } from 'expo-router';
import {
  Bell,
  LayoutDashboard,
  Moon,
  Plus,
  PlusCircle,
  Search,
  Settings,
  Sun,
  User,
  UserPlus,
  Users,
} from 'lucide-react-native';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme, useThemedStyles } from '../../src/context/ThemeContext';
import { getUnreadUrgentCount, onActivityChanged } from '../../src/db/activityRepo';
import { CommandPalette } from '../../src/components/ui/CommandPalette';
import { NotificationBellPanel } from '../../src/components/ui/NotificationBellPanel';
import { PulseBeacon, SpringButton } from '../../src/components/ui/Motion';
import { hardShadow, MONO_FONT, type AppTheme } from '../../src/theme/theme';

function PlutilyaMark() {
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  return (
    <View style={[styles.monoBadge, hardShadow('sm', theme.textPrimary)]}>
      <Text style={styles.monoBadgeText}>P</Text>
    </View>
  );
}

export default function TabsLayout() {
  const router = useRouter();
  const pathname = usePathname();
  const { width } = useWindowDimensions();
  const isDesktop = Platform.OS === 'web' && width >= 960;
  const { theme, isDark, toggleTheme } = useTheme();
  const { user } = useAuth();
  const styles = useThemedStyles(createStyles);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [unreadAlerts, setUnreadAlerts] = useState(0);

  useEffect(() => {
    const refreshBadge = () => {
      void getUnreadUrgentCount().then(setUnreadAlerts).catch(() => {});
    };
    refreshBadge();
    return onActivityChanged(refreshBadge);
  }, []);

  // Global web keyboard shortcuts: Ctrl+K (search), N (new drop), G (squad)
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((v) => !v);
        return;
      }
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || paletteOpen) return;
      if (!e.ctrlKey && !e.metaKey && !e.altKey) {
        if (e.key.toLowerCase() === 'n') {
          router.navigate('/(tabs)/add-expense');
        } else if (e.key.toLowerCase() === 'g') {
          router.navigate('/(tabs)/groups');
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [paletteOpen, router]);

  const activeRoute = pathname.includes('add-expense')
    ? 'add-expense'
    : pathname.includes('friends')
      ? 'friends'
      : pathname.includes('groups')
        ? 'groups'
        : pathname.includes('settings')
          ? 'settings'
          : 'dashboard';

  const navItems = [
    {
      key: 'dashboard',
      label: 'Overview',
      route: '/(tabs)/dashboard' as const,
      icon: (color: string) => <LayoutDashboard size={15} color={color} strokeWidth={2.3} />,
    },
    {
      key: 'add-expense',
      label: 'New Drop',
      route: '/(tabs)/add-expense' as const,
      icon: (color: string) => <PlusCircle size={15} color={color} strokeWidth={2.3} />,
    },
    {
      key: 'friends',
      label: 'Friends',
      route: '/(tabs)/friends' as const,
      icon: (color: string) => <UserPlus size={15} color={color} strokeWidth={2.3} />,
    },
    {
      key: 'groups',
      label: 'Squad',
      route: '/(tabs)/groups' as const,
      icon: (color: string) => <Users size={15} color={color} strokeWidth={2.3} />,
    },
    {
      key: 'settings',
      label: 'Settings',
      route: '/(tabs)/settings' as const,
      icon: (color: string) => <Settings size={15} color={color} strokeWidth={2.3} />,
    },
  ];

  const tabsTree = (
    <Tabs
      screenOptions={{
        lazy: true,
        sceneStyle: { backgroundColor: theme.canvas },
        headerShown: !isDesktop,
        headerStyle: {
          backgroundColor: theme.sidebar,
          borderBottomWidth: 1.5,
          borderBottomColor: theme.border,
        },
        headerTitleStyle: {
          color: theme.textPrimary,
          fontSize: 16,
          fontWeight: '900',
          letterSpacing: 0.4,
        },
        headerShadowVisible: false,
        headerTintColor: theme.textPrimary,
        headerRight: () => (
          <View style={styles.mobileHeaderRight}>
            <TouchableOpacity
              style={styles.bellCircleBtn}
              onPress={() => setNotifOpen((v) => !v)}
              accessibilityLabel="Notifications"
            >
              <Bell size={15} color={theme.textPrimary} />
              {unreadAlerts > 0 ? (
                <View style={styles.bellBadge}>
                  <Text style={styles.bellBadgeText}>
                    {unreadAlerts > 9 ? '9+' : String(unreadAlerts)}
                  </Text>
                </View>
              ) : null}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.mobileIconBtn}
              onPress={toggleTheme}
              accessibilityLabel="Toggle theme"
            >
              {isDark ? (
                <Sun size={16} color={theme.yellow} />
              ) : (
                <Moon size={16} color={theme.textPrimary} />
              )}
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.mobileIconBtn}
              onPress={() => setPaletteOpen(true)}
              accessibilityLabel="Search"
            >
              <Search size={16} color={theme.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.mobileIconBtn}
              onPress={() => router.push('/profile/me' as `/profile/${string}`)}
              accessibilityLabel="Open Profile"
            >
              <User size={16} color={theme.textPrimary} />
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.localPillSm}
              onPress={() =>
                router.push(user ? ('/profile/me' as `/profile/${string}`) : '/auth')
              }
              accessibilityLabel="Profile and Account"
            >
              <User size={11} color={theme.mintInk} />
              <Text style={styles.localPillTextSm} numberOfLines={1}>
                {user ? `@${user.username}` : 'Sign In'}
              </Text>
            </TouchableOpacity>
          </View>
        ),
        tabBarStyle: isDesktop
          ? { display: 'none' }
          : {
              backgroundColor: theme.tabBar,
              borderTopColor: theme.border,
              borderTopWidth: 1.5,
              height: 76,
              paddingBottom: 12,
              paddingTop: 6,
            },
        tabBarItemStyle: { paddingVertical: 2 },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '800',
          lineHeight: 14,
          marginTop: 1,
        },
        tabBarActiveTintColor: theme.yellow,
        tabBarInactiveTintColor: theme.textMuted,
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Dashboard',
          headerTitle: 'PLUTILYA',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.tabWrap, focused && styles.tabWrapActive]}>
              <LayoutDashboard
                size={19}
                color={focused ? theme.yellowInk : color}
                strokeWidth={2.4}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="add-expense"
        options={{
          title: 'Add',
          headerTitle: 'NEW DROP',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.tabWrap, focused && styles.tabWrapActive]}>
              <PlusCircle
                size={19}
                color={focused ? theme.yellowInk : color}
                strokeWidth={2.4}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="friends"
        options={{
          title: 'Friends',
          headerTitle: 'FRIENDS',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.tabWrap, focused && styles.tabWrapActive]}>
              <UserPlus
                size={19}
                color={focused ? theme.yellowInk : color}
                strokeWidth={2.4}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="groups"
        options={{
          title: 'Squad',
          headerTitle: 'SQUAD & DUES',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.tabWrap, focused && styles.tabWrapActive]}>
              <Users
                size={19}
                color={focused ? theme.yellowInk : color}
                strokeWidth={2.4}
              />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          headerTitle: 'SETTINGS',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.tabWrap, focused && styles.tabWrapActive]}>
              <Settings
                size={19}
                color={focused ? theme.yellowInk : color}
                strokeWidth={2.4}
              />
            </View>
          ),
        }}
      />
    </Tabs>
  );

  return (
    <View style={styles.root}>
      {isDesktop ? (
        <View style={styles.desktopShell}>
          <View style={styles.topHeader}>
            <View style={styles.topHeaderInner}>
              <TouchableOpacity
                style={styles.brandBtn}
                onPress={() => router.navigate('/(tabs)/dashboard')}
              >
                <PlutilyaMark />
                <View>
                  <Text style={styles.brandTitle}>PLUTILYA</Text>
                  <Text style={styles.brandTag}>// NEO-LEDGER</Text>
                </View>
              </TouchableOpacity>

              <View style={styles.navDock}>
                {navItems.map((item) => {
                  const active = activeRoute === item.key;
                  return (
                    <SpringButton
                      key={item.key}
                      onPress={() => router.navigate(item.route)}
                      scaleTo={0.96}
                    >
                      <View
                        style={[
                          styles.dockPill,
                          active && styles.dockPillActive,
                        ]}
                      >
                        {item.icon(active ? theme.yellowInk : theme.textSecondary)}
                        <Text
                          style={[
                            styles.dockLabel,
                            active && styles.dockLabelActive,
                          ]}
                        >
                          {item.label}
                        </Text>
                      </View>
                    </SpringButton>
                  );
                })}
              </View>

              <View style={styles.topRight}>
                <TouchableOpacity
                  style={styles.bellCircleBtn}
                  onPress={() => setNotifOpen((v) => !v)}
                  accessibilityLabel="Notifications"
                >
                  <Bell size={15} color={theme.textPrimary} />
                  {unreadAlerts > 0 ? (
                    <View style={styles.bellBadge}>
                      <Text style={styles.bellBadgeText}>
                        {unreadAlerts > 9 ? '9+' : String(unreadAlerts)}
                      </Text>
                    </View>
                  ) : null}
                </TouchableOpacity>

                <SpringButton onPress={toggleTheme}>
                  <View
                    style={styles.themeToggleBtn}
                    accessibilityLabel={
                      isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'
                    }
                  >
                    {isDark ? (
                      <Sun size={14} color={theme.yellow} />
                    ) : (
                      <Moon size={14} color={theme.textPrimary} />
                    )}
                    <Text style={styles.themeToggleText}>
                      {isDark ? 'Light' : 'Dark'}
                    </Text>
                  </View>
                </SpringButton>

                <SpringButton onPress={() => setPaletteOpen(true)}>
                  <View style={styles.searchPill}>
                    <Search size={13} color={theme.textSecondary} />
                    <Text style={styles.searchPillText}>Search</Text>
                    <View style={styles.kbdWrap}>
                      <Text style={styles.kbdText}>Ctrl K</Text>
                    </View>
                  </View>
                </SpringButton>

                <SpringButton
                  onPress={() =>
                    router.push(
                      user ? ('/profile/me' as `/profile/${string}`) : '/auth',
                    )
                  }
                >
                  <View style={styles.localPill}>
                    <PulseBeacon color={theme.mintInk} size={4} />
                    <Text style={styles.localPillText} numberOfLines={1}>
                      {user ? `@${user.username}` : 'GUEST · SIGN IN'}
                    </Text>
                  </View>
                </SpringButton>

                <SpringButton
                  onPress={() =>
                    router.push('/profile/me' as `/profile/${string}`)
                  }
                >
                  <View style={styles.searchPill}>
                    <User size={13} color={theme.textSecondary} />
                    <Text style={styles.searchPillText}>Profile</Text>
                  </View>
                </SpringButton>

                <SpringButton onPress={() => router.navigate('/(tabs)/add-expense')}>
                  <View style={[styles.quickCta, hardShadow('sm', theme.textPrimary)]}>
                    <Plus size={14} color={theme.yellowInk} strokeWidth={2.8} />
                    <Text style={styles.quickCtaText}>Drop</Text>
                  </View>
                </SpringButton>
              </View>
            </View>
          </View>

          <View style={styles.tabsHost}>{tabsTree}</View>
        </View>
      ) : (
        tabsTree
      )}

      {paletteOpen ? (
        <CommandPalette
          visible={paletteOpen}
          onClose={() => setPaletteOpen(false)}
        />
      ) : null}

      <NotificationBellPanel
        visible={notifOpen}
        onClose={() => setNotifOpen(false)}
      />
    </View>
  );
}

const createStyles = (THEME: AppTheme) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: THEME.canvas },
    desktopShell: { flex: 1 },

    topHeader: {
      backgroundColor: THEME.sidebar,
      borderBottomWidth: 1.5,
      borderBottomColor: THEME.border,
    },
    topHeaderInner: {
      height: 62,
      maxWidth: 1220,
      width: '100%',
      alignSelf: 'center',
      paddingHorizontal: 20,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 12,
    },
    brandBtn: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    monoBadge: {
      width: 30,
      height: 30,
      borderRadius: 7,
      backgroundColor: THEME.yellow,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    monoBadgeText: {
      color: THEME.yellowInk,
      fontSize: 17,
      fontWeight: '900',
    },
    brandTitle: {
      color: THEME.textPrimary,
      fontSize: 15,
      fontWeight: '900',
      letterSpacing: 0.8,
      lineHeight: 17,
    },
    brandTag: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 9,
      fontWeight: '800',
      letterSpacing: 0.9,
    },

    navDock: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: THEME.field,
      borderRadius: 99,
      padding: 4,
      borderWidth: 1,
      borderColor: THEME.border,
      gap: 4,
    },
    dockPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 13,
      paddingVertical: 7,
      borderRadius: 99,
    },
    dockPillActive: {
      backgroundColor: THEME.yellow,
    },
    dockLabel: {
      color: THEME.textSecondary,
      fontSize: 13,
      fontWeight: '700',
    },
    dockLabelActive: {
      color: THEME.yellowInk,
      fontWeight: '900',
    },

    topRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    themeToggleBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.surface,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 7,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    themeToggleText: {
      color: THEME.textPrimary,
      fontSize: 11,
      fontWeight: '800',
    },
    searchPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      backgroundColor: THEME.surface,
      borderRadius: 99,
      paddingHorizontal: 11,
      paddingVertical: 7,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    searchPillText: {
      color: THEME.textSecondary,
      fontSize: 12,
      fontWeight: '600',
    },
    kbdWrap: {
      backgroundColor: THEME.field,
      borderRadius: 5,
      paddingHorizontal: 5,
      paddingVertical: 2,
      borderWidth: 1,
      borderColor: THEME.border,
    },
    kbdText: {
      fontFamily: MONO_FONT,
      color: THEME.textMuted,
      fontSize: 10,
      fontWeight: '800',
    },
    localPill: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.mint,
      borderRadius: 99,
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    localPillText: {
      fontFamily: MONO_FONT,
      color: THEME.mintInk,
      fontSize: 10,
      fontWeight: '900',
      letterSpacing: 0.7,
    },
    quickCta: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
      backgroundColor: THEME.yellow,
      borderRadius: 8,
      paddingHorizontal: 12,
      paddingVertical: 7,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    quickCtaText: {
      color: THEME.yellowInk,
      fontSize: 12,
      fontWeight: '900',
    },

    tabsHost: { flex: 1 },

    mobileHeaderRight: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      marginRight: 12,
    },
    mobileIconBtn: {
      width: 32,
      height: 32,
      borderRadius: 8,
      backgroundColor: THEME.surface,
      borderWidth: 1,
      borderColor: THEME.border,
      alignItems: 'center',
      justifyContent: 'center',
    },
    localPillSm: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
      backgroundColor: THEME.mint,
      borderRadius: 99,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    localDotInk: {
      width: 6,
      height: 6,
      borderRadius: 3,
      backgroundColor: THEME.mintInk,
    },
    localPillTextSm: {
      fontFamily: MONO_FONT,
      color: THEME.mintInk,
      fontSize: 10,
      fontWeight: '900',
    },
    tabWrap: {
      paddingHorizontal: 12,
      paddingVertical: 2,
      borderRadius: 8,
    },
    tabWrapActive: {
      backgroundColor: THEME.yellow,
      borderWidth: 1.5,
      borderColor: THEME.ctaBorder,
    },
    bellCircleBtn: {
      width: 34,
      height: 34,
      borderRadius: 17,
      backgroundColor: THEME.surface,
      borderWidth: 1,
      borderColor: THEME.borderStrong,
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
    },
    bellBadge: {
      position: 'absolute',
      top: -3,
      right: -3,
      minWidth: 16,
      height: 16,
      borderRadius: 8,
      backgroundColor: THEME.danger,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: 3,
    },
    bellBadgeText: {
      color: '#FFFFFF',
      fontSize: 9,
      fontWeight: '900',
    },
  });
