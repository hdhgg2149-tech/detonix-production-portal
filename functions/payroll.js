const HOURLY_RATE_INR = 100;

function calculatePayroll(productionMinutes, deductedMinutes, suspendedMinutes, bannedMinutes) {
  const amounts = [productionMinutes, deductedMinutes, suspendedMinutes, bannedMinutes];
  if (!amounts.every(Number.isInteger) || amounts.some((amount) => amount < 0)) {
    throw new TypeError("Payroll time values must be non-negative whole minutes.");
  }
  const nonPayableMinutes = deductedMinutes + suspendedMinutes + bannedMinutes;
  if (nonPayableMinutes > productionMinutes) {
    throw new RangeError("Combined non-payable time cannot exceed production time.");
  }
  const payableMinutes = productionMinutes - nonPayableMinutes;
  const salary = Math.round((payableMinutes / 60) * HOURLY_RATE_INR * 100) / 100;
  return {
    nonPayableMinutes,
    payableMinutes,
    hourlyRate: HOURLY_RATE_INR,
    salary
  };
}

module.exports = { HOURLY_RATE_INR, calculatePayroll };
