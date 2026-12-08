import { lazy, Suspense } from 'react';
import { ActivityIndicator } from 'react-native';
import { useTheme } from '../../src/context/ThemeContext';

const ExpenseForm = lazy(() => import('../../src/components/expenses/ExpenseForm'));

export default function AddExpenseScreen() {
  const { theme } = useTheme();
  return (
    <Suspense fallback={<ActivityIndicator color={theme.primaryGlow} style={{ flex: 1 }} />}>
      <ExpenseForm />
    </Suspense>
  );
}
