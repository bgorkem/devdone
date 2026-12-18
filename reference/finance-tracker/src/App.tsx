import { useEffect, useState, type FormEvent } from "react";
import { loadExpenses, saveExpenses, totalLabel, rowLabel, type Expense } from "./expenses";

export default function App() {
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState("");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [expenses, setExpenses] = useState<Expense[]>(() => loadExpenses());
  const [confirmingClear, setConfirmingClear] = useState(false);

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
        </div>
        <table>
          <tbody>
            {expenses.map((expense, index) => (
              <tr key={`${expense.date}-${expense.category}-${index}`}>
                <td>{rowLabel(expense)}</td>
                <td>{expense.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="total">{totalLabel(expenses)}</p>
      </section>
    </main>
  );
}
