import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ReactNode } from 'react';
import { useThemedStyles } from '../../context/ThemeContext';
import type { AppTheme } from '../../theme/theme';

export const WORKSPACE_BREAKPOINT = 1040;
export const WORKSPACE_WIDTH = 1136;

export type WorkspaceTone = 'accent' | 'mint' | 'violet' | 'coral';

export function WorkspaceIcon({ color, children }: { color: WorkspaceTone; children: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return <View style={[styles.icon, styles[color]]}>{children}</View>;
}

export function WorkspaceTitle({ title, children }: { title: string; children?: ReactNode }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View style={styles.heading}>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      {children}
    </View>
  );
}

export function LedgerTabs<T extends string>({ options, selected, onSelect }: {
  options: readonly { value: T; label: string }[];
  selected: T;
  onSelect: (value: T) => void;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessibilityRole="tablist" style={styles.tabs}>
      {options.map(({ value, label }) => {
        const active = selected === value;
        return (
          <Pressable
            key={value}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            onPress={() => onSelect(value)}
            style={({ pressed }) => [styles.tab, active && styles.tabActive, pressed && styles.pressed]}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>{label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function LedgerAction({ children, onPress, disabled = false, secondary = false, icon }: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
  icon?: ReactNode;
}) {
  const styles = useThemedStyles(createStyles);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.action, secondary && styles.secondary, (pressed || disabled) && styles.pressed]}
    >
      {icon}
      <Text style={[styles.actionText, secondary && styles.secondaryText]}>{children}</Text>
    </Pressable>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  icon: { width: 37, height: 37, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  accent: { backgroundColor: theme.primaryTint },
  mint: { backgroundColor: theme.successBg },
  violet: { backgroundColor: theme.infoBg },
  coral: { backgroundColor: theme.dangerBg },
  heading: { minHeight: 48, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  title: { flexShrink: 1, color: theme.textPrimary, fontSize: 32, fontWeight: '800', letterSpacing: -1.05 },
  tabs: { flexDirection: 'row', padding: 4, gap: 4, backgroundColor: theme.field, borderRadius: 14, borderWidth: 1, borderColor: theme.border },
  tab: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10, paddingHorizontal: 8, paddingVertical: 4 },
  tabActive: { backgroundColor: theme.surfaceElevated, borderWidth: 1, borderColor: theme.border },
  tabText: { color: theme.textSecondary, fontSize: 14, fontWeight: '700', textAlign: 'center' },
  tabTextActive: { color: theme.textPrimary },
  action: { minHeight: 48, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, paddingHorizontal: 16, paddingVertical: 9, backgroundColor: theme.primary, borderRadius: 10, ...Platform.select({ web: { outlineOffset: 3 } }) },
  secondary: { backgroundColor: theme.surfaceElevated, borderWidth: 1, borderColor: theme.border },
  actionText: { fontWeight: '800', fontSize: 15, color: theme.yellowInk, textAlign: 'center' },
  secondaryText: { color: theme.textPrimary },
  pressed: { opacity: 0.7 },
});
