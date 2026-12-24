const test = require("node:test");
const assert = require("node:assert/strict");
const { makeEmployeeId, makeTemporaryPassword, employeeLoginEmail } = require("../credentials");

test("generates employee IDs that map to the synthetic sign-in account", () => {
  const id = makeEmployeeId();
  assert.match(id, /^DX-[A-F0-9]{12}$/);
  assert.equal(employeeLoginEmail(id), `${id.toLowerCase().replace("-", "")}@login.detonix.invalid`);
});

test("generates a long random temporary password", () => {
  const password = makeTemporaryPassword();
  assert.match(password, /^[A-Z][a-z]+(?:-[a-z]+){4}-\d{2}$/);
  assert.ok(password.length >= 25 && password.length <= 48);
});

test("rejects malformed employee IDs when making sign-in aliases", () => {
  assert.throws(() => employeeLoginEmail("DX-HACK"), TypeError);
});
