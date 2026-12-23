import { useEffect, useState, type FormEvent } from "react";
import {
  loadExpenses,
  saveExpenses,
  totalLabel,
  rowLabel,
  monthlyBars,
  chartScale,
  formatGBP,
  type Expense,
} from "./expenses";

const PLOT_HEIGHT = 200;

export default function App() {
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>(() => loadExpenses());
  const [confirmingClear, setConfirmingClear] = useState(false);
  const [selectedCategory, setSelectedCategory] = useState("");
  const categories = [...new Set(expenses.map((expense) => expense.category).filter(Boolean))];
  const visibleExpenses = selectedCategory
    ? expenses.filter((expense) => expense.category === selectedCategory)
    : expenses;
  const bars = monthlyBars(expenses);
  const scale = chartScale(Math.max(0, ...bars.map((bar) => bar.amount)));

  useEffect(() => {
    saveExpenses(expenses);
  }, [expenses]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = Number(amount);
    if (amount.trim() === "" || !Number.isFinite(value) || value === 0) {
      setError("Enter an amount");
      setConfirmation("");
      return;
    }
    setExpenses((current) => [
      ...current,
      { amount: value, category: category.trim(), date, note: note.trim() },
    ]);
    setError("");
    setConfirmation("Expense added");
    setAmount("");
    setCategory("");
    setDate("");
    setNote("");
  }

  return (
    <main className="shell">
      <h1>Finance Tracker</h1>
      <form className="expense-form" onSubmit={onSubmit}>
        <label>
          Amount
          <input value={amount} onChange={(event) => setAmount(event.target.value)} inputMode="decimal" />
        </label>
        <label>
          Category
          <input value={category} onChange={(event) => setCategory(event.target.value)} />
        </label>
        <label>
          Date
          <input type="date" value={date} onChange={(event) => setDate(event.target.value)} />
        </label>
        <label>
          Note
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
        </label>
        <button type="submit">Add expense</button>
        {error ? (
          <p className="message error" role="alert">
            {error}
          </p>
        ) : null}
        {confirmation ? (
          <p className="message confirmation" role="status">
            {confirmation}
          </p>
        ) : null}
      </form>
      <section className="expenses" aria-labelledby="expenses-heading">
        <div className="expenses-toolbar">
          <h2 id="expenses-heading">Expenses</h2>
          <button type="button" onClick={() => setConfirmingClear(true)}>
            Clear all
          </button>
          {confirmingClear ? (
            <button
              type="button"
              onClick={() => {
                setExpenses([]);
                setConfirmingClear(false);
              }}
            >
              Confirm clear
            </button>
          ) : null}
          <label>
            Filter by category
            <select
              value={selectedCategory}
              onChange={(event) => setSelectedCategory(event.target.value)}
            >
              <option value="">All categories</option>
              {categories.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        </div>
        <table>
          <tbody>
            {visibleExpenses.map((expense, index) => (
              <tr key={`${expense.date}-${expense.category}-${index}`}>
                <td>{rowLabel(expense)}</td>
                <td>{expense.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {/* Intentional bug for DevDone CI: total stays on unfiltered expenses. */}
        <p className="total">{totalLabel(expenses)}</p>
      </section>
      <figure className="chart" aria-label="Monthly spending">
        <h2>Monthly spending</h2>
        {bars.length === 0 || scale === 0 ? (
          <p className="chart-empty">No spending yet</p>
        ) : (
          <div className="plot">
            <div className="axis" aria-hidden="false">
              {[scale, scale / 2, 0].map((tick) => (
                <span
                  key={tick}
                  className="tick"
                  style={{ bottom: `${(tick / scale) * PLOT_HEIGHT}px` }}
                >
                  {formatGBP(tick).replace(/\.00$/, "")}
                </span>
              ))}
            </div>
            <div className="plot-main">
              <div className="bars">
                {bars.map((bar) => (
                  <div className="chart-column" key={bar.name}>
                    <div
                      className="chart-bar"
                      style={{ height: `${(bar.amount / scale) * PLOT_HEIGHT}px` }}
                    />
                  </div>
                ))}
              </div>
              <div className="months">
                {bars.map((bar) => (
                  <div className="chart-month" key={bar.name}>{bar.name}</div>
                ))}
              </div>
            </div>
          </div>
        )}
      </figure>
    </main>
  );
}
