import { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { Tabs } from 'expo-router';
import {
  LayoutDashboard,
  PlusCircle,
  Users,
  Settings,
} from 'lucide-react-native';
import { GLASS_BLUR, THEME } from '../../src/theme/theme';

const NATIVE_DRIVER = Platform.OS !== 'web';

function TabIcon({
  focused,
  children,
}: {
  focused: boolean;
  children: React.ReactNode;
}) {
  const scale = useRef(new Animated.Value(focused ? 1.08 : 1)).current;

  useEffect(() => {
    Animated.spring(scale, {
      toValue: focused ? 1.08 : 1,
      speed: 24,
      bounciness: 10,
      useNativeDriver: NATIVE_DRIVER,
    }).start();
  }, [focused, scale]);

  return (
    <Animated.View
      style={[
        styles.iconWrap,
        focused && styles.iconWrapActive,
        { transform: [{ scale }] },
      ]}
    >
      {focused ? <View style={styles.activeDot} /> : null}
      {children}
    </Animated.View>
  );
}

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        lazy: false,
        sceneStyle: { backgroundColor: THEME.canvas },
        headerStyle: {
          backgroundColor: THEME.canvas,
          borderBottomWidth: 1,
          borderBottomColor: THEME.border,
          ...(GLASS_BLUR ?? {}),
        },
        headerTitleStyle: {
          color: THEME.textPrimary,
          fontSize: 19,
          fontWeight: '900',
          letterSpacing: -0.4,
        },
        headerShadowVisible: false,
        headerTintColor: THEME.textPrimary,
        tabBarStyle: {
          backgroundColor: THEME.tabBar,
          borderTopColor: THEME.borderStrong,
          borderTopWidth: 1,
          height: 74,
          paddingBottom: 10,
          paddingTop: 7,
          ...(GLASS_BLUR ?? {}),
        },
        tabBarItemStyle: {
          paddingVertical: 2,
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          lineHeight: 14,
          marginTop: 2,
        },
        tabBarActiveTintColor: THEME.primaryGlow,
        tabBarInactiveTintColor: THEME.textMuted,
      }}
    >
      <Tabs.Screen
        name="dashboard"
        options={{
          title: 'Dashboard',
          headerTitle: 'Plutilya · Leonida',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <LayoutDashboard size={20} color={color} strokeWidth={focused ? 2.5 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="add-expense"
        options={{
          title: 'Add',
          headerTitle: 'New Drop',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <PlusCircle size={20} color={color} strokeWidth={focused ? 2.5 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="groups"
        options={{
          title: 'Squad',
          headerTitle: 'Squad & Dues',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <Users size={20} color={color} strokeWidth={focused ? 2.5 : 2} />
            </TabIcon>
          ),
        }}
      />
      <Tabs.Screen
        name="settings"
        options={{
          title: 'Settings',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon focused={focused}>
              <Settings size={20} color={color} strokeWidth={focused ? 2.5 : 2} />
            </TabIcon>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconWrap: {
    paddingHorizontal: 16,
    paddingVertical: 4,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconWrapActive: {
    backgroundColor: 'rgba(255, 95, 162, 0.22)',
    borderWidth: 1,
    borderColor: 'rgba(255, 148, 196, 0.35)',
  },
  activeDot: {
    position: 'absolute',
    top: -7,
    width: 18,
    height: 3,
    borderRadius: 2,
    backgroundColor: THEME.primary,
  },
});
