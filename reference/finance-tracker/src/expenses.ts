export type Expense = {
  amount: number;
  category: string;
  date: string;
  note: string;
};

export function formatGBP(amount: number): string {
  return `£${amount.toFixed(2)}`;
}

export function rowLabel(expense: Expense): string {
  return `${formatGBP(expense.amount)}, ${expense.category}`;
}

export function totalOf(expenses: Expense[]): number {
  return expenses.reduce((sum, expense) => sum + expense.amount, 0);
}

export function totalLabel(expenses: Expense[]): string {
  return `Total ${formatGBP(totalOf(expenses))}`;
}
