import { lazy, Suspense, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { CalculatorDialog } from '../../../src/components/ui/CalculatorDialog';
import { LedgerAction } from '../../../src/components/ui/LedgerUI';
import { useAuth } from '../../../src/context/AuthContext';
import { ExpenseAmountContext, type CalculatorTarget } from '../../../src/context/ExpenseAmountContext';
import { useTheme, useThemedStyles } from '../../../src/context/ThemeContext';
import { getExpenseEditSeed, type ExpenseEditSeed } from '../../../src/db/expenseEditRepo';
import { commitExpenseEdit } from '../../../src/services/supabaseSync';
import type { AppTheme } from '../../../src/theme/theme';
import { createSalt } from '../../../src/utils/authValidation';

const ExpenseForm = lazy(() => import('../../../src/components/expenses/ExpenseForm'));

export default function EditExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const { theme } = useTheme();
  const styles = useThemedStyles(createStyles);
  const expenseId = Number(id);
  const userId = user?.id ?? null;
  const [result, setResult] = useState<{ id: number; seed: ExpenseEditSeed | null; error?: string }>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!Number.isInteger(expenseId) || expenseId <= 0) return;
    let active = true;
    void getExpenseEditSeed(expenseId, userId).then((seed) => {
      if (active) setResult({ id: expenseId, seed });
    }).catch(() => {
      if (active) setResult({ id: expenseId, seed: null, error: 'Could not open this receipt for editing.' });
    });
    return () => { active = false; };
  }, [attempt, expenseId, userId]);

  const loaded = result?.id === expenseId ? result : undefined;
  return (
    <>
      <Stack.Screen options={{ title: 'Edit expense' }} />
      {loaded?.seed ? <EditDraft key={expenseId} seed={loaded.seed} /> : (
        <View style={styles.empty}>
          {!Number.isInteger(expenseId) || expenseId <= 0 || loaded ? (
            <>
              <Text style={styles.body}>{loaded?.error ?? 'Only the creator can edit an existing expense.'}</Text>
              {loaded?.error && <LedgerAction secondary onPress={() => { setResult(undefined); setAttempt((current) => current + 1); }}>Try again</LedgerAction>}
              <LedgerAction secondary onPress={() => router.canGoBack() ? router.back() : router.replace('/(tabs)/dashboard')}>Go back</LedgerAction>
            </>
          ) : <ActivityIndicator color={theme.primaryGlow} accessibilityLabel="Loading expense" />}
        </View>
      )}
    </>
  );
}

function EditDraft({ seed }: { seed: ExpenseEditSeed }) {
  const router = useRouter();
  const { theme } = useTheme();
  const [revisionKey] = useState(() => `plu_${createSalt()}`);
  const [amount, setAmount] = useState<string | null>(() => seed.expense.amount.toFixed(2));
  const [itemPrice, setItemPrice] = useState('');
  const [details, setDetails] = useState(true);
  const [itemTransfer, setItemTransfer] = useState(0);
  const [target, setTarget] = useState<CalculatorTarget | null>(null);

  return (
    <ExpenseAmountContext.Provider value={{
      amount, setAmount, itemPrice, setItemPrice, details, setDetails, itemTransfer,
      openCalculator: (destination = 'bill') => setTarget(destination),
    }}>
      <Suspense fallback={<ActivityIndicator color={theme.primaryGlow} style={{ flex: 1 }} />}>
        <ExpenseForm edit={{ seed, onSave: async (draft, financial) => {
          const currentId = await commitExpenseEdit(seed.expense, draft, financial, revisionKey);
          if (currentId === seed.expense.id && router.canGoBack()) router.back();
          else router.dismissTo(`/expense/${currentId}`);
        } }} />
      </Suspense>
      <CalculatorDialog target={target} onClose={() => setTarget(null)} onUse={(value, destination) => {
        if (destination === 'bill') setAmount(value);
        else {
          setItemPrice(value);
          setDetails(true);
          setItemTransfer((current) => current + 1);
        }
        setTarget(null);
      }} />
    </ExpenseAmountContext.Provider>
  );
}

const createStyles = (theme: AppTheme) => StyleSheet.create({
  empty: { flex: 1, backgroundColor: theme.canvas, alignItems: 'center', justifyContent: 'center', gap: 12, padding: 18 },
  body: { color: theme.textSecondary, textAlign: 'center', fontSize: 15 },
});
