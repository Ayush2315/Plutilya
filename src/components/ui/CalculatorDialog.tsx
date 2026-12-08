import { useEffect, useState } from 'react';
import { Modal, Platform, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { ArrowUpRight, Calculator, Delete, X } from 'lucide-react-native';
import { useTheme, useThemedStyles } from '../../context/ThemeContext';
import type { CalculatorTarget } from '../../context/ExpenseAmountContext';
import type { AppTheme } from '../../theme/theme';
import { EMPTY_CALCULATOR, formatCalculation, getCalculatorExpense, pressCalculatorKey } from '../../utils/calculator';
import { LedgerAction, WORKSPACE_BREAKPOINT } from './LedgerUI';

const rows = [
  [['clear', 'AC', 'Clear'], ['backspace', '⌫', 'Delete last digit'], ['%', '%', 'Percent'], ['/', '÷', 'Divide']],
  [['7', '7'], ['8', '8'], ['9', '9'], ['*', '×', 'Multiply']],
  [['4', '4'], ['5', '5'], ['6', '6'], ['-', '−', 'Subtract']],
  [['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'Add']],
  [['0', '0'], ['.', '.', 'Decimal point'], ['=', '=', 'Calculate result']],
] as const;

export function CalculatorDialog({ target, onClose, onUse }: {
  target: CalculatorTarget | null;
  onClose: () => void;
  onUse: (amount: string, destination: CalculatorTarget) => void;
}) {
  const [state, setState] = useState(EMPTY_CALCULATOR);
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const { width, height } = useWindowDimensions();
  const desktop = Platform.OS === 'web' && width >= WORKSPACE_BREAKPOINT;
  const visible = target !== null;
  const amount = getCalculatorExpense(state);
  const destinations: CalculatorTarget[] = target === 'item' ? ['item', 'bill'] : ['bill', 'item'];

  useEffect(() => {
    if (!visible || Platform.OS !== 'web') return;
    let enteringExpression = false;
    function onKeyDown(event: KeyboardEvent) {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Tab') {
        enteringExpression = false;
        return;
      }
      if (event.key === 'Escape') {
        onClose();
        return;
      }
      if (event.key === 'Enter' && !enteringExpression && (event.target as HTMLElement | null)?.closest('button:focus-visible,[role=button]:focus-visible')) return;
      const key = { Enter: '=', Backspace: 'backspace', Delete: 'clear' }[event.key] ?? event.key;
      if (!/^[0-9.+*/%=-]$/.test(key) && key !== 'backspace' && key !== 'clear') return;
      event.preventDefault();
      event.stopPropagation();
      enteringExpression = true;
      setState((current) => pressCalculatorKey(current, key));
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose, visible]);

  return (
    <Modal transparent visible={visible} animationType="fade" onRequestClose={onClose}>
      <View style={[styles.overlay, desktop && styles.desktopOverlay]}>
        <Pressable style={StyleSheet.absoluteFill} accessible={false} tabIndex={-1} onPress={onClose} />
        <View accessibilityViewIsModal role="dialog" aria-label="Calculator"
          style={styles.dialog}>
          <ScrollView style={{ maxHeight: Math.max(140, height - (desktop ? 104 : 48)) }} contentContainerStyle={styles.content}
            keyboardShouldPersistTaps="handled" bounces={false}>
            <View style={styles.header}>
              <View style={styles.titleRow}>
                <Calculator size={18} color={theme.primaryGlow} />
                <Text accessibilityRole="header" style={styles.title}>Calculator</Text>
              </View>
              <Pressable accessibilityRole="button" accessibilityLabel="Close calculator" onPress={onClose}
                style={({ pressed }) => [styles.close, pressed && styles.active]}>
                <X size={19} color={theme.textSecondary} />
              </Pressable>
            </View>
            <View style={styles.display} accessibilityLiveRegion="polite">
              <Text numberOfLines={1} style={styles.expression}>
                {state.completed ? `${formatCalculation(state.completed.expression)} =` : ' '}
              </Text>
              <Text adjustsFontSizeToFit numberOfLines={1} style={styles.number}>{formatCalculation(state.expression || '0')}</Text>
              {state.error && <Text style={styles.error}>{state.error}</Text>}
            </View>
            {rows.map((row) => (
              <View key={row[0][0]} style={styles.row}>
                {row.map(([key, label, name]) => {
                  const operator = row[row.length - 1][0] === key || key === '%';
                  return (
                    <Pressable key={key} accessibilityRole="button" accessibilityLabel={name ?? label}
                      onPress={() => setState((current) => pressCalculatorKey(current, key))}
                      style={({ pressed }) => [
                        styles.key, operator && styles.operator, key === '=' && styles.equals,
                        pressed && styles.active,
                      ]}>
                      {key === 'backspace'
                        ? <Delete size={18} color={theme.textPrimary} />
                        : <Text style={[styles.keyText, key === '=' && styles.equalsText]}>{label}</Text>}
                    </Pressable>
                  );
                })}
              </View>
            ))}
            {destinations.map((destination) => (
              <LedgerAction key={destination} secondary={destination !== target} disabled={!amount}
                onPress={() => { if (amount) onUse(amount, destination); }}
                icon={<ArrowUpRight size={17} color={destination === target ? theme.yellowInk : theme.textPrimary} />}>
                {destination === 'bill' ? 'Use as bill total' : 'Use as item price'}
              </LedgerAction>
            ))}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: theme.overlayBg, padding: 14 },
  desktopOverlay: { justifyContent: 'flex-start', alignItems: 'flex-end', paddingTop: 71, paddingRight: 74 },
  dialog: { width: '100%', maxWidth: 340, borderRadius: 22, backgroundColor: theme.surface, borderColor: theme.border, borderWidth: 1, overflow: 'hidden' },
  content: { padding: 13, gap: 7 },
  header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingLeft: 4 },
  titleRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  title: { color: theme.textPrimary, fontSize: 17, fontWeight: '800' },
  close: { minHeight: 44, minWidth: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  display: { minHeight: 85, backgroundColor: theme.field, borderColor: theme.borderSpecular, borderWidth: 1, borderRadius: 10, padding: 11, alignItems: 'stretch', justifyContent: 'flex-end', marginBottom: 3 },
  expression: { color: theme.textSecondary, fontSize: 13, textAlign: 'right' },
  number: { color: theme.textPrimary, fontSize: 33, fontWeight: '800', textAlign: 'right', fontVariant: ['tabular-nums'] },
  error: { color: theme.danger, fontSize: 13, textAlign: 'right' },
  row: { flexDirection: 'row', gap: 6 },
  key: { flex: 1, minHeight: 46, borderRadius: 10, backgroundColor: theme.surfaceElevated, alignItems: 'center', justifyContent: 'center' },
  operator: { backgroundColor: theme.primaryTint },
  equals: { flex: 2, backgroundColor: theme.primary },
  keyText: { color: theme.textPrimary, fontSize: 19, fontWeight: '700' },
  equalsText: { color: theme.yellowInk },
  active: { opacity: 0.72 },
});
