import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_CALCULATOR, getCalculatorExpense, pressCalculatorKey } from '../src/utils/calculator.ts';

const press = (keys, state = EMPTY_CALCULATOR) => keys.reduce(pressCalculatorKey, state);
const enter = (expression) => press([...expression, '=']);

test('calculator applies precedence, handles decimal arithmetic and divides an expense', () => {
  assert.equal(enter('2+3*4').expression, '14');
  assert.equal(enter('0.1+0.2').expression, '0.3');
  assert.equal(enter('1.2*10').expression, '12');
  assert.equal(enter('6*-2').expression, '-12');
  assert.equal(enter('200*15%').expression, '30');
  assert.equal(getCalculatorExpense(enter('150/3')), '50.00');
});

test('calculator rounds results to paise for expenses and rejects invalid amounts', () => {
  assert.equal(getCalculatorExpense(enter('100/3')), '33.33');
  assert.equal(getCalculatorExpense(enter('1.005')), '1.01');
  assert.equal(getCalculatorExpense(enter('-150/3')), null);
  assert.equal(getCalculatorExpense(enter('10000000000')), null);
  assert.equal(getCalculatorExpense(enter('0')), null);
});

test('calculator keeps input editable and supports chaining a result', () => {
  const original = enter('1+2');
  assert.equal(press(['*', '4', '='], original).expression, '12');
  assert.equal(press(['5'], original).expression, '5');
  assert.equal(press(['backspace', '2', '='], enter('3/0')).expression, '1.5');
  assert.equal(enter('3/0').error, 'Cannot divide by zero.');
  assert.equal(enter('3+').error, 'Complete the calculation.');
  assert.deepEqual(press(['clear'], enter('3/0')), EMPTY_CALCULATOR);
});
