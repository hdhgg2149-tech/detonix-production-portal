import { initializeApp } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  onAuthStateChanged,
  setPersistence,
  browserSessionPersistence,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-functions.js";
import { firebaseConfig, functionsRegion } from "./firebase-config.js";

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const functions = getFunctions(app, functionsRegion);
const call = (name, data = {}) => httpsCallable(functions, name)(data);
const $ = (selector) => document.querySelector(selector);
const authScreen = $("#auth-screen");
const requestScreen = $("#request-access-screen");
const workspace = $("#workspace");
const authForm = $("#auth-form");
const authStatus = $("#auth-status");
const requestStatus = $("#request-status");
const reportStatus = $("#report-status");
const dateInput = $("#production-form").elements.workDate;
let loadingUser = false;
let refreshTimer = null;

const now = new Date();
$("#today-label").textContent = new Intl.DateTimeFormat("en", {
  weekday: "short", month: "short", day: "2-digit"
}).format(now).toUpperCase();
dateInput.value = localDateValue();
await setPersistence(auth, browserSessionPersistence);

function localDateValue() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

function showOnly(screen) {
  authScreen.hidden = screen !== authScreen;
  requestScreen.hidden = screen !== requestScreen;
  workspace.hidden = screen !== workspace;
}

function showMessage(element, message, isError = false) {
  element.textContent = message;
  element.classList.toggle("error", isError);
}

async function employeeLoginEmail(identifier) {
  const normalized = String(identifier || "").trim();
  if (/^DX-[A-Fa-f0-9]{12}$/.test(normalized)) {
    return `${normalized.toLowerCase().replace("-", "")}@login.detonix.invalid`;
  }
  const result = await call("resolveEmployeeLogin", { identifier: normalized });
  return result.data.loginAlias;
}

function hours(value) {
  return `${(Number(value || 0) / 60).toFixed(2)} hrs`;
}

function money(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

function textNode(tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  return element;
}

function renderOwnRecords(records) {
  const container = $("#my-records");
  container.replaceChildren();
  if (!records.length) {
    container.append(textNode("p", "empty-state", "No reports yet. Submit your first production report above."));
    return;
  }
  for (const record of records) {
    const row = document.createElement("article");
    row.className = "record-row";
    const detail = document.createElement("div");
    detail.append(textNode("strong", "", record.workDate));
    detail.append(textNode("small", "", `${hours(record.productionMinutes)} production · ${hours(record.payableMinutes)} payable`));
    const pay = textNode("strong", "record-pay", money(record.salary));
    row.append(detail, pay);
    row.append(textNode("p", "record-adjustments",
      `Deducted ${hours(record.deductedMinutes)} · Suspended ${hours(record.suspendedMinutes)} · Banned ${hours(record.bannedMinutes)}`));
    if (record.driveLink) {
      const link = document.createElement("a");
      link.href = record.driveLink;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.textContent = "Open Drive file ↗";
      row.append(link);
    }
    if (record.payrollNote) row.append(textNode("p", "record-adjustments", `Payroll note: ${record.payrollNote}`));
    row.append(textNode("span", `sync-tag ${record.sheetSyncStatus === "synced" ? "synced" : ""}`,
      record.sheetSyncStatus === "synced" ? "SHEET SYNCED" : "SHEET SYNC PENDING"));
    container.append(row);
  }
}

function renderAdminRecords(records) {
  const body = $("#admin-records");
  body.replaceChildren();
  for (const record of records) {
    const row = document.createElement("tr");
    row.dataset.reportId = record.id;
    const who = document.createElement("td");
    who.append(textNode("strong", "", record.name));
    who.append(textNode("small", "", `${record.email || "No contact email"} · ${record.workDate}`));
    row.append(who, textNode("td", "", hours(record.productionMinutes)));
    for (const key of ["deductedMinutes", "suspendedMinutes", "bannedMinutes"]) {
      const cell = document.createElement("td");
      const input = document.createElement("input");
      input.type = "number";
      input.min = "0";
      input.step = "0.25";
      input.value = (Number(record[key] || 0) / 60).toFixed(2);
      input.setAttribute("aria-label", `${key.replace("Minutes", "")} hours for ${record.name}`);
      input.dataset.adjustment = key;
      cell.append(input);
      row.append(cell);
    }
    row.append(textNode("td", "computed-cell", hours(record.payableMinutes)));
    row.append(textNode("td", "computed-cell", money(record.salary)));
    const noteCell = document.createElement("td");
    const note = document.createElement("input");
    note.type = "text";
    note.maxLength = 500;
    note.value = record.payrollNote || "";
    note.placeholder = "Optional note";
    note.dataset.adjustment = "payrollNote";
    noteCell.append(note);
    row.append(noteCell);
    const actionCell = document.createElement("td");
    const save = textNode("button", "small-action", "Save");
    save.type = "button";
    save.addEventListener("click", () => saveAdjustment(row, record));
    actionCell.append(save);
    row.append(actionCell);
    body.append(row);
  }
}

function renderEmployees(employees) {
  const body = $("#admin-employees");
  body.replaceChildren();
  if (!employees.length) {
    const row = document.createElement("tr");
    row.append(textNode("td", "empty-state", "No employee accounts have been generated yet."));
    body.append(row);
    return;
  }
  for (const employee of employees) {
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    nameCell.append(textNode("strong", "", employee.name));
    nameCell.append(textNode("small", "", employee.active ? "Active" : "Disabled"));
    row.append(nameCell, textNode("td", "computed-cell", employee.employeeId));
    const contact = [employee.contactEmail, employee.phone].filter(Boolean).join(" · ") || "—";
    row.append(textNode("td", "", contact));
    const actionCell = document.createElement("td");
    const reset = textNode("button", "small-action", "Generate new password");
    reset.type = "button";
    reset.addEventListener("click", () => resetEmployeePassword(employee, reset));
    actionCell.append(reset);
    row.append(actionCell);
    body.append(row);
  }
}

function renderAccessRequests(requests) {
  const body = $("#admin-requests");
  body.replaceChildren();
  if (!requests.length) {
    const row = document.createElement("tr");
    row.append(textNode("td", "empty-state", "No pending employee access requests."));
    body.append(row);
    return;
  }
  for (const request of requests) {
    const row = document.createElement("tr");
    const nameCell = document.createElement("td");
    nameCell.append(textNode("strong", "", request.name));
    nameCell.append(textNode("small", "", `Request ${request.id.slice(0, 8)}`));
    row.append(nameCell, textNode("td", "", request.contactEmail), textNode("td", "", request.phone));
    row.append(textNode("td", "", new Date(request.requestedAt).toLocaleString()));
    const actions = document.createElement("td");
    const approve = textNode("button", "small-action", "Approve & issue login");
    approve.type = "button";
    approve.addEventListener("click", () => reviewAccessRequest(request, "approve", approve));
    const reject = textNode("button", "small-action secondary-action", "Reject");
    reject.type = "button";
    reject.addEventListener("click", () => reviewAccessRequest(request, "reject", reject));
    actions.append(approve, reject);
    row.append(actions);
    body.append(row);
  }
}

async function reviewAccessRequest(request, decision, button) {
  button.disabled = true;
  try {
    if (decision === "approve") {
      const result = await call("approveAccessRequest", { requestId: request.id });
      showCredentials(result.data, "Request approved. Copy these one-time credentials and send them privately to the employee.");
      showMessage(reportStatus, result.data.sheetSynced
        ? "Employee approved and Credentials Sheet synced."
        : "Employee approved; Credentials Sheet sync is pending and will retry automatically.");
    } else {
      await call("rejectAccessRequest", { requestId: request.id });
      showMessage(reportStatus, "Access request rejected.");
    }
    await loadReports();
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not review this request.", true);
  } finally {
    button.disabled = false;
  }
}

function minutesFromHours(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount) || amount < 0 || amount > 24) {
    throw new Error("Adjustment hours must be between 0 and 24.");
  }
  const minutes = Math.round(amount * 60);
  if (Math.abs(amount * 60 - minutes) > 0.0001) {
    throw new Error("Use quarter-hour increments for payroll adjustments.");
  }
  return minutes;
}

async function saveAdjustment(row, record) {
  const button = row.querySelector("button");
  button.disabled = true;
  const inputs = Object.fromEntries([...row.querySelectorAll("[data-adjustment]")].map((input) => [
    input.dataset.adjustment, input.value
  ]));
  try {
    const result = await call("updatePayrollAdjustment", {
      reportId: record.id,
      deductedMinutes: minutesFromHours(inputs.deductedMinutes),
      suspendedMinutes: minutesFromHours(inputs.suspendedMinutes),
      bannedMinutes: minutesFromHours(inputs.bannedMinutes),
      payrollNote: inputs.payrollNote
    });
    showMessage(reportStatus, result.data.sheetSynced
      ? "Payroll adjustment saved and synced to the team Sheet."
      : "Adjustment saved securely; Sheet sync is pending. Use Retry Sheet sync.");
    await loadReports();
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not save this payroll adjustment.", true);
  } finally {
    button.disabled = false;
  }
}

async function resetEmployeePassword(employee, button) {
  button.disabled = true;
  try {
    const result = await call("resetEmployeePassword", { uid: employee.uid });
    showCredentials(result.data, "New password generated. Copy and privately deliver it to this employee.");
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not generate a replacement password.", true);
  } finally {
    button.disabled = false;
  }
}

function showCredentials(credentials, message) {
  const output = $("#new-credentials");
  output.replaceChildren();
  output.hidden = false;
  output.append(textNode("strong", "", message));
  const values = document.createElement("div");
  values.className = "credential-values";
  values.append(textNode("span", "", `Employee ID: ${credentials.employeeId}`));
  values.append(textNode("span", "", `Temporary password: ${credentials.password}`));
  output.append(values);
  const copyButton = textNode("button", "small-action", "Copy credentials");
  copyButton.type = "button";
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(`Employee ID: ${credentials.employeeId}\nTemporary password: ${credentials.password}`);
      copyButton.textContent = "Copied";
    } catch {
      showMessage(reportStatus, "Clipboard access failed. Select and copy the credentials manually.", true);
    }
  });
  output.append(copyButton);
  output.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function loadReports() {
  const result = await call("getMyReports");
  renderOwnRecords(result.data.reports);
  const production = result.data.reports.reduce((sum, record) => sum + record.productionMinutes, 0);
  const nonPayable = result.data.reports.reduce((sum, record) => sum + record.nonPayableMinutes, 0);
  const salary = result.data.reports.reduce((sum, record) => sum + record.salary, 0);
  $("#summary-production").replaceChildren(
    document.createTextNode(`${(production / 60).toFixed(2)} `), textNode("small", "", "hrs")
  );
  $("#summary-deducted").replaceChildren(
    document.createTextNode(`${(nonPayable / 60).toFixed(2)} `), textNode("small", "", "hrs")
  );
  $("#summary-pay").textContent = money(salary);
  $("#admin-panel").hidden = !result.data.isAdmin;
  $("#admin-employees-panel").hidden = !result.data.isAdmin;
  $("#admin-requests-panel").hidden = !result.data.isAdmin;
  if (result.data.isAdmin) {
    const [allReports, employees, accessRequests] = await Promise.all([
      call("getAdminReports"),
      call("getAdminEmployees"),
      call("getPendingAccessRequests")
    ]);
    renderAdminRecords(allReports.data.reports);
    renderEmployees(employees.data.employees);
    renderAccessRequests(accessRequests.data.requests);
  }
}

async function showSignedInWorkspace(user) {
  if (loadingUser) return;
  loadingUser = true;
  try {
    const result = await call("getMyProfile");
    await loadReports();
    $("#account-label").textContent = result.data.name;
    $("#account-id").textContent = `Employee ID: ${result.data.employeeId}`;
    showOnly(workspace);
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(async () => {
      if (!auth.currentUser) return;
      try {
        await loadReports();
      } catch {
        showMessage(reportStatus, "Automatic refresh failed. Your saved reports remain safe; use Refresh to retry.", true);
      }
    }, 60_000);
  } catch {
    showOnly(authScreen);
    showMessage(authStatus, "This account is not active in Detonix. Ask an administrator to issue valid employee credentials.", true);
    await signOut(auth);
  } finally {
    loadingUser = false;
  }
}

onAuthStateChanged(auth, (user) => {
  if (!user) {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = null;
    showOnly(authScreen);
    return;
  }
  void showSignedInWorkspace(user);
});

authForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = $("#auth-submit");
  button.disabled = true;
  showMessage(authStatus, "Checking employee credentials...");
  try {
    const email = await employeeLoginEmail($("#auth-id").value);
    await signInWithEmailAndPassword(auth, email, $("#auth-password").value);
    showMessage(authStatus, "");
  } catch (error) {
    showMessage(authStatus, error.message && !error.code
      ? error.message
      : error.code === "auth/too-many-requests"
        ? "Too many sign-in attempts. Wait a little and try again."
        : "Employee ID or password is not correct.", true);
  } finally {
    button.disabled = false;
  }
});

$("#sign-out").addEventListener("click", () => signOut(auth));

$("#request-access-toggle").addEventListener("click", () => {
  showMessage(requestStatus, "");
  showOnly(requestScreen);
});

$("#request-back").addEventListener("click", () => showOnly(authScreen));

$("#request-access-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  showMessage(requestStatus, "Sending your request for admin approval...");
  try {
    await call("requestEmployeeAccess", {
      name: form.elements.name.value.trim(),
      contactEmail: form.elements.email.value.trim(),
      phone: form.elements.phone.value.trim()
    });
    form.reset();
    showMessage(requestStatus, "Request received. A Detonix administrator must approve it before credentials are issued.");
  } catch (error) {
    showMessage(requestStatus, error.message || "Could not submit the access request.", true);
  } finally {
    button.disabled = false;
  }
});

$("#production-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const hoursWorked = Number(form.elements.hours.value);
  const minutesWorked = Number(form.elements.minutes.value);
  const totalMinutes = hoursWorked * 60 + minutesWorked;
  if (!Number.isInteger(hoursWorked) || hoursWorked < 0 || hoursWorked > 24 ||
      !Number.isInteger(minutesWorked) || minutesWorked < 0 || minutesWorked > 59 ||
      totalMinutes <= 0 || totalMinutes > 1440) {
    showMessage(reportStatus, "Enter production time greater than zero and no more than 24 hours.", true);
    return;
  }
  const driveLink = form.elements.driveLink.value.trim();
  try {
    const url = new URL(driveLink);
    if (url.protocol !== "https:" || url.hostname !== "drive.google.com") throw new Error();
  } catch {
    showMessage(reportStatus, "Enter a valid Google Drive HTTPS share link.", true);
    return;
  }
  button.disabled = true;
  showMessage(reportStatus, "Saving your private production report...");
  try {
    const result = await call("submitProductionReport", {
      workDate: form.elements.workDate.value,
      productionMinutes: totalMinutes,
      driveLink,
      notes: form.elements.notes.value.trim()
    });
    form.reset();
    dateInput.value = localDateValue();
    showMessage(reportStatus, result.data.sheetSynced
      ? "Your report is saved and synced to the team Sheet."
      : "Your report is saved privately. Sheet sync is pending and visible to admins.");
    await loadReports();
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not save the report. Try again.", true);
  } finally {
    button.disabled = false;
  }
});

$("#refresh-records").addEventListener("click", async () => {
  try {
    await loadReports();
    showMessage(reportStatus, "Your private reports are up to date.");
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not refresh reports.", true);
  }
});

$("#sync-pending").addEventListener("click", async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const result = await call("syncPendingReports");
    showMessage(reportStatus, `Sheet sync complete: ${result.data.synced} synced, ${result.data.failed} still pending.`);
    await loadReports();
  } catch (error) {
    showMessage(reportStatus, error.message || "Could not retry Sheet sync.", true);
  } finally {
    button.disabled = false;
  }
});
