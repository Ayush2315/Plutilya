const MAX_LENGTH = 64;
const MAX_VALUE = 1e15;

type Calculation = { value: number; text: string };
export type CalculatorState = {
  expression: string;
  completed: { expression: string; result: Calculation } | null;
  error: string | null;
};

export const EMPTY_CALCULATOR: CalculatorState = { expression: '', completed: null, error: null };

function calculate(expression: string): Calculation {
  const tokens = expression.match(/(?:\d+(?:\.\d*)?|\.\d+)|[-+*/%]/g) ?? [];
  if (tokens.join('') !== expression) throw new Error('Complete the calculation.');
  let index = 0;

  function readNumber() {
    const negative = tokens[index] === '-';
    if (negative) index++;
    const token = tokens[index++];
    if (!token || !/\d/.test(token)) throw new Error('Complete the calculation.');
    let value = (negative ? -1 : 1) * Number(token);
    if (tokens[index] === '%') {
      index++;
      value /= 100;
    }
    return value;
  }

  function readProduct() {
    let product = readNumber();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const operator = tokens[index++];
      const value = readNumber();
      if (operator === '/' && value === 0) throw new Error('Cannot divide by zero.');
      product = operator === '*' ? product * value : product / value;
    }
    return product;
  }

  let total = readProduct();
  while (index < tokens.length) {
    const operator = tokens[index++];
    if (operator !== '+' && operator !== '-') throw new Error('Complete the calculation.');
    const product = readProduct();
    total = operator === '+' ? total + product : total - product;
  }
  if (!Number.isFinite(total) || Math.abs(total) >= MAX_VALUE) throw new Error('Result is too large.');
  const value = Number(total.toPrecision(15));
  return {
    value,
    text: value.toLocaleString('en-IN', { useGrouping: false, maximumSignificantDigits: 15 }),
  };
}

export function pressCalculatorKey(state: CalculatorState, key: string): CalculatorState {
  if (key === 'clear') return EMPTY_CALCULATOR;
  if (key === 'backspace') {
    return { ...EMPTY_CALCULATOR, expression: state.expression.slice(0, -1) };
  }
  if (key === '=') {
    if (!state.expression || state.completed) return state;
    try {
      const result = calculate(state.expression);
      return { expression: result.text, completed: { expression: state.expression, result }, error: null };
    } catch (error) {
      return { ...state, error: error instanceof Error ? error.message : 'Could not calculate.' };
    }
  }

  const isOperator = /^[-+*/]$/.test(key);
  let expression = state.completed && !isOperator && key !== '%' ? '' : state.expression;
  if (isOperator) {
    if (!expression && key !== '-') return state;
    if (/[-+*/]$/.test(expression)) {
      if (key === '-' && /[*/]$/.test(expression)) {
        expression += key;
      } else if (expression === '-') {
        return state;
      } else {
        expression = expression.replace(/[-+*/]+$/, '') + key;
      }
    } else {
      expression += key;
    }
  } else if (key === '%') {
    if (!/\d$/.test(expression)) return state;
    expression += key;
  } else if (/^[\d.]$/.test(key)) {
    if (expression.endsWith('%')) return state;
    const entry = expression.match(/[\d.]+$/)?.[0] ?? '';
    if (key === '.' && entry.includes('.')) return state;
    if (key === '.' && !entry) expression += '0';
    if (key !== '.' && entry === '0') expression = expression.slice(0, -1);
    expression += key;
  } else {
    return state;
  }
  if (expression.length > MAX_LENGTH) return state;
  return { ...EMPTY_CALCULATOR, expression };
}

export function formatCalculation(expression: string) {
  return expression.replace(/[*\/-]/g, (key) => ({ '*': '×', '/': '÷', '-': '−' })[key] ?? key);
}

export function getCalculatorExpense(state: CalculatorState): string | null {
  const evaluated = pressCalculatorKey(state, '=').completed;
  if (!evaluated) return null;
  const { value } = evaluated.result;
  const paise = Math.round(Number((value * 100).toPrecision(15)));
  return paise > 0 && paise < 1e12 ? (paise / 100).toFixed(2) : null;
}
