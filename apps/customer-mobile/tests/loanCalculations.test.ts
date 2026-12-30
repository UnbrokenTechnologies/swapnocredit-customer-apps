/// <reference types="node" />
import { describe, it } from "node:test";
import { strict as assert } from "node:assert";
import {
  activeOptions,
  availableChoice,
  buildLoanQuote,
  calculateDailyTerms,
  calculateInterestOnlyTerms,
  calculateStandardTerms,
  computeNonScheduledOutstanding,
  computeRowOutstanding,
  deriveEmiStatus,
  formatINR,
  formatSqlDate,
  getApplicationTermMonths,
  initialChoice,
  selectType,
  todayISTDate,
  weeklyDueDate,
  weeklyTerms,
} from "../src/domain/loanCalculations.ts";

describe("Swapno Credit loan calculation parity", () => {
  it("matches the mandatory ₹10,000 / 30-week / 5% monthly flat / 3% upfront fee fixture", () => {
    const terms = weeklyTerms(10000, 30, 5, 3);
    assert.deepEqual(terms, {
      principal: 10000,
      weeks: 30,
      monthlyRate: 5,
      feeRate: 3,
      interest: 3500,
      fee: 300,
      net: 9700,
      total: 13500,
      emi: 450,
      finalEmi: 450,
    });

    assert.equal(weeklyDueDate("2027-01-01", 1), "2027-01-08");
    assert.equal(weeklyDueDate("2027-01-01", 30), "2027-07-30");

    // Fee changes only affect net disbursement, never repayment total
    const zeroFee = weeklyTerms(10000, 30, 5, 0);
    assert.equal(zeroFee?.net, 10000);
    assert.equal(zeroFee?.total, 13500);

    const higherFee = weeklyTerms(10000, 30, 5, 4.25);
    assert.equal(higherFee?.fee, 425);
    assert.equal(higherFee?.net, 9575);
    assert.equal(higherFee?.total, 13500);
  });

  it("handles non-even final instalments at exact paise precision", () => {
    const t = weeklyTerms(12345.67, 31, 4.15, 4.25);
    if (!t) throw new Error("Expected weeklyTerms result");
    assert.deepEqual([t.fee, t.total, t.emi, t.finalEmi], [524.69, 16051.63, 517.79, 517.93]);
    assert.equal(
      Math.round(t.emi * 100) * 30 + Math.round(t.finalEmi * 100),
      Math.round(t.total * 100)
    );
  });

  it("supports daily, standard (including 0%), and interest-only quotes", () => {
    const daily = calculateDailyTerms(10000, 20, 120, 2);
    assert.deepEqual(daily, {
      principal: 10000,
      flatRate: 20,
      tenureDays: 120,
      feeRate: 2,
      fee: 200,
      net: 9800,
      interest: 2000,
      totalRepayable: 12000,
      dailyEmi: 100,
      finalEmi: 100,
    });

    const stdZero = calculateStandardTerms(12000, 0, 12, 0);
    assert.equal(stdZero?.monthlyEmi, 1000);
    assert.equal(stdZero?.estimatedTotalInterest, 0);

    const ioQuote = buildLoanQuote({
      loanType: "interest_only",
      principal: 50000,
      interestRate: 12,
      feePercent: 2,
      termMonths: 12,
    });
    assert.equal(ioQuote?.regularInstalment, 500);
    assert.equal(ioQuote?.totalPayable, null);
    assert.equal(ioQuote?.netProceeds, 49000);

    const ioTerms = calculateInterestOnlyTerms(50000, 12, 12, 2);
    assert.equal(ioTerms?.monthlyInterestDue, 500);
  });

  it("preserves legacy term_months normalization without leaking compatibility months", () => {
    assert.equal(getApplicationTermMonths("weekly", 12, 120, 30), 12);
    assert.equal(getApplicationTermMonths("weekly", 12, 120, 360), 84);
    assert.equal(getApplicationTermMonths("daily", 4, 120), 12);
    assert.equal(getApplicationTermMonths("daily", 24, 730), 25);
    assert.equal(getApplicationTermMonths("standard", 24, 120), 24);
  });

  it("filters active loan options and requires explicit choice for multiple rates", () => {
    const raw = [
      { value: "weekly", active: true, rates: [{ rate: 5, active: true }, { rate: 6, active: false }, { rate: 7, active: true }] },
      { value: "daily", active: false, rates: [{ rate: 20, active: true }] },
      { value: "standard", active: true, rates: [{ rate: 0, active: true }] },
    ];
    const active = activeOptions(raw);
    assert.deepEqual(active.map((o) => o.value), ["weekly", "standard"]);
    assert.equal(selectType(active, "weekly").interest_rate, "");
    assert.equal(initialChoice(active, "standard").interest_rate, "0");
    assert.equal(availableChoice(active, { loan_type: "weekly", interest_rate: "6" }).valid, false);
    assert.equal(availableChoice(active, { loan_type: "weekly", interest_rate: "7" }).valid, true);
  });

  it("formats Indian currency and IST calendar dates cleanly", () => {
    assert.equal(formatINR(100000), "₹1,00,000");
    assert.equal(formatINR(450.75), "₹450.75");
    assert.equal(formatSqlDate("2027-01-08"), "08 Jan 2027");
    assert.match(todayISTDate(new Date("2027-01-01T19:00:00Z")), /^2027-01-02$/);
  });

  it("derives EMI row statuses accurately and never counts pending interest as paid", () => {
    const today = "2027-02-01";
    assert.equal(
      deriveEmiStatus({ id: "1", installment_no: 1, due_date: "2027-01-25", amount: 450, paid_amount: 0, status: "pending" }, today),
      "overdue"
    );
    assert.equal(
      deriveEmiStatus({ id: "2", installment_no: 2, due_date: "2027-02-01", amount: 450, paid_amount: 0, status: "pending" }, today),
      "due"
    );
    assert.equal(
      deriveEmiStatus({ id: "3", installment_no: 3, due_date: "2027-02-08", amount: 450, paid_amount: 0, status: "pending" }, today),
      "upcoming"
    );
    assert.equal(
      deriveEmiStatus({ id: "4", installment_no: 4, due_date: "2027-01-18", amount: 450, paid_amount: 450, status: "paid" }, today),
      "paid"
    );
    assert.equal(
      computeRowOutstanding({ id: "5", installment_no: 5, due_date: "2027-02-01", amount: 450, paid_amount: 150, status: "pending" }),
      300
    );

    const ioOutstanding = computeNonScheduledOutstanding({
      status: "active",
      remainingBalance: 10000,
      interestRate: 12,
      startDate: "2027-01-01",
      settledInterestCyclesCount: 0,
      today: new Date("2027-02-15T12:00:00+05:30"),
    });
    assert.equal(ioOutstanding, 10200);
  });
});
