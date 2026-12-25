const { openDatabase } = require("./database");

async function createDemoDatabase() {
  const db = await openDatabase(":memory:");
  try {
    const now = new Date();
    const monthAt = (offset) => {
      const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    };
    const month = monthAt(0);
    const today = `${month}-${String(now.getDate()).padStart(2, "0")}`;
    db.updateProfile({ displayName: "Alex Morgan", currency: "INR" });
    const bank = db.createAccount({ name: "Everyday Bank", type: "Savings", purpose: "Monthly spending", startingBalance: 125000 });
    const reserve = db.createAccount({ name: "Reserve Bank", type: "Savings", purpose: "Annual reserve", startingBalance: 60000 });
    const broker = db.createAccount({ name: "Sample Brokerage", type: "Investment", startingBalance: 0 });
    const retirement = db.createAccount({ name: "EPF retirement", type: "Investment", startingBalance: 0, isRetirementAccount: true });
    db.createHolding({ name: "EPF balance", type: "EPF", accountId: retirement.id, currentValue: 480000 });
    const card = db.createAccount({ name: "Rewards Card", type: "Credit card", startingBalance: 8500 });
    const emergency = db.createGoal({ name: "Emergency fund", target: 300000, saved: 0 });
    const home = db.createGoal({ name: "Home down payment", target: 2000000, saved: 0 });
    const trip = db.createGoal({ name: "Japan trip", target: 250000, saved: 0 });
    const annual = db.createGoal({ name: "Annual expenses", target: 120000, trackingMode: "annual_funding", fundingYear: now.getFullYear(), saved: 0 });
    db.createHolding({ name: "Emergency FD", type: "Fixed deposit", currentValue: 130000, goalId: emergency.id, investmentDate: `${monthAt(-4)}-10` });
    db.createHolding({ name: "Emergency cash", type: "Savings", accountId: reserve.id, goalId: emergency.id, currentValue: 40000 });
    db.createHolding({ name: "Broad market index", type: "Mutual funds", accountId: broker.id, goalId: home.id, currentValue: 320000 });
    db.createHolding({ name: "Equity portfolio", type: "Stocks", accountId: broker.id, currentValue: 145000 });
    db.createGoalActivity({ goalId: trip.id, kind: "contribution", name: "Trip savings", amount: 45000, date: today });
    db.createGoalActivity({ goalId: annual.id, kind: "contribution", name: "Annual reserve contribution", amount: 12000, date: today });
    db.updateEmergencySavings({ goalIds: [emergency.id], expenseSource: "plan_needs", monthlyExpenses: 0, targetMonths: 6 });
    for (const m of [monthAt(-1), month]) {
      db.updateMonthlySalary(m, 145000);
      for (const [label, amount, allocationType] of [
        ["Rent", 32000, "needs"], ["Household expenses", 18000, "needs"],
        ["Dining and outings", 9000, "wants"], ["Index fund SIP", 25000, "savings"],
        ["Emergency savings", 10000, "savings"],
      ]) db.createBudgetItem({ month: m, section: "plan", label, amount, allocationType, completed: label === "Rent" });
      db.createBudgetItem({ month: m, section: "credit_card", label: "Rewards Card", amount: 1200, completed: false });
      db.createSavingsTarget({ month: m, name: "Index fund SIP", target: 25000, manualSaved: 18000 });
      for (const [name, category, amount] of [
        ["Rent", "Housing & rent", 32000], ["Cook", "Household help", 5000],
        ["Groceries", "Food & dining", 8500], ["Dining", "Food & dining", 4200],
      ]) db.createMonthlySpending({ month: m, name, category, amount });
    }
    db.createExtraMoney({ month, name: "Freelance income", amount: 12000 });
    db.createTransaction({ type: "income", amount: 145000, description: "Salary", category: "Salary", date: today, accountId: bank.id });
    db.createTransaction({ type: "expense", amount: 32000, description: "Rent", category: "Home", date: today, accountId: bank.id });
    db.createTransaction({ type: "expense", amount: 1200, description: "Dinner", category: "Food & dining", date: today, accountId: card.id });
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}

module.exports = { createDemoDatabase };
