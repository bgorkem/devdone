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

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

export type MonthBar = { name: string; amount: number };

export function monthlyBars(expenses: Expense[]): MonthBar[] {
  const sums = new Map<number, number>();
  for (const expense of expenses) {
    const month = Number((expense.date ?? "").slice(5, 7));
    if (month < 1 || month > 12) continue;
    sums.set(month, (sums.get(month) ?? 0) + expense.amount);
  }
  return [...sums.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([month, amount]) => ({ name: MONTHS[month - 1]!, amount }));
}

/** Round the axis up so the tallest bar stays inside the plot. */
export function chartScale(peak: number): number {
  if (peak <= 0) return 0;
  const exp = Math.floor(Math.log10(peak));
  const base = 10 ** exp;
  const n = peak / base;
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return nice * base;
}

const STORAGE_KEY = "devdone-finance-expenses";

export function loadExpenses(): Expense[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Expense[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveExpenses(expenses: Expense[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(expenses));
}
