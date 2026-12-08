import { createContext } from 'react';

export type CalculatorTarget = 'bill' | 'item';

export const ExpenseAmountContext = createContext<{
  amount: string | null;
  setAmount: (amount: string | null) => void;
  itemPrice: string;
  setItemPrice: (price: string) => void;
  details: boolean;
  setDetails: (open: boolean) => void;
  itemTransfer: number;
  openCalculator: (target?: CalculatorTarget) => void;
}>({
  amount: null, setAmount: () => {},
  itemPrice: '', setItemPrice: () => {},
  details: false, setDetails: () => {},
  itemTransfer: 0, openCalculator: () => {},
});
