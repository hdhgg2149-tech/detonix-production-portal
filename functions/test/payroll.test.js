const test = require("node:test");
const assert = require("node:assert/strict");
const { calculatePayroll, HOURLY_RATE_INR } = require("../payroll");

test("calculates INR pay after all non-payable categories", () => {
  const payroll = calculatePayroll(600, 60, 30, 30);
  assert.equal(payroll.nonPayableMinutes, 120);
  assert.equal(payroll.payableMinutes, 480);
  assert.equal(payroll.hourlyRate, 100);
  assert.equal(payroll.salary, 800);
});

test("permits adjustments to reduce payable time to zero, never below", () => {
  const payroll = calculatePayroll(60, 15, 15, 30);
  assert.equal(payroll.payableMinutes, 0);
  assert.equal(payroll.salary, 0);
});

test("rejects combined adjustments greater than production time", () => {
  assert.throws(() => calculatePayroll(60, 30, 20, 15), RangeError);
});

test("rejects fractional-minute and negative values", () => {
  assert.throws(() => calculatePayroll(60, 1.5, 0, 0), TypeError);
  assert.throws(() => calculatePayroll(60, -1, 0, 0), TypeError);
});

test("uses the requested INR hourly rate", () => {
  assert.equal(HOURLY_RATE_INR, 100);
});
