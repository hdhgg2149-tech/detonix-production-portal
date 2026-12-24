const { createHash } = require("node:crypto");
const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { defineString } = require("firebase-functions/params");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const logger = require("firebase-functions/logger");
const { calculatePayroll } = require("./payroll");
const { makeEmployeeId, makeTemporaryPassword, employeeLoginEmail } = require("./credentials");

initializeApp();

const SHEET_ID = defineString("SHEET_ID");
const SHEET_TAB = defineString("SHEET_TAB", { default: "Reports" });
const CREDENTIALS_TAB = defineString("CREDENTIALS_TAB", { default: "Credentials" });
const RATE = defineString("HOURLY_RATE_INR", { default: "100" });
const db = getFirestore();

const SHEET_HEADERS = [
  "Report ID",
  "Submitted at (UTC)",
  "Work date",
  "Worker name",
  "Worker email",
  "Mobile number",
  "Production hours",
  "Production minutes",
  "Deducted hours",
  "Suspended hours",
  "Banned hours",
  "Total non-payable hours",
  "Payable hours",
  "Hourly rate (INR)",
  "Salary (INR)",
  "Google Drive link",
  "Work summary",
  "Payroll note",
  "Sheet sync status"
];

const CREDENTIALS_HEADERS = [
  "Request ID",
  "Employee ID",
  "Employee name",
  "Contact email",
  "Mobile number",
  "Account status",
  "Requested at (UTC)",
  "Approved at (UTC)",
  "Login alias",
  "Sheet sync status"
];

async function requireAuthenticated(request) {
  if (!request.auth) throw new HttpsError("unauthenticated", "Sign in to continue.");
  if (!request.auth.token.employeeId && request.auth.token.admin !== true) {
    throw new HttpsError("permission-denied", "A Detonix-issued employee account is required.");
  }
  const user = await getAuth().getUser(request.auth.uid);
  const validSince = user.tokensValidAfterTime
    ? Math.floor(Date.parse(user.tokensValidAfterTime) / 1000)
    : 0;
  if (user.disabled || Number(request.auth.token.auth_time || 0) < validSince) {
    throw new HttpsError("unauthenticated", "These credentials were replaced. Sign in again with your current password.");
  }
  return request.auth;
}

async function requireAdmin(request) {
  const identity = await requireAuthenticated(request);
  if (identity.token.admin !== true) throw new HttpsError("permission-denied", "Administrator access is required.");
  return identity;
}

async function enforceRateLimit(request, action, maxRequests, windowMs) {
  const ip = String(request.rawRequest?.ip || "unknown");
  const key = createHash("sha256").update(`${action}|${ip}`).digest("hex");
  const ref = db.collection("rateLimits").doc(key);
  const now = Date.now();
  const allowed = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    const current = snapshot.exists ? snapshot.data() : {};
    const startedAt = Number(current.windowStartedAt || 0);
    const count = now - startedAt < windowMs ? Number(current.count || 0) : 0;
    if (count >= maxRequests) return false;
    transaction.set(ref, {
      action,
      windowStartedAt: now - startedAt < windowMs ? startedAt : now,
      count: count + 1
    });
    return true;
  });
  if (!allowed) {
    throw new HttpsError("resource-exhausted", "Too many attempts. Wait a little and try again.");
  }
}

function validateReport(data) {
  const workDate = String(data.workDate || "");
  const productionMinutes = Number(data.productionMinutes);
  const driveLink = String(data.driveLink || "").trim();
  const notes = String(data.notes || "").trim();
  const date = new Date(`${workDate}T00:00:00.000Z`);
  let driveUrl;
  try {
    driveUrl = new URL(driveLink);
  } catch {
    throw new HttpsError("invalid-argument", "Enter a valid Google Drive link.");
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(workDate) || Number.isNaN(date.getTime()) ||
      date.toISOString().slice(0, 10) !== workDate) {
    throw new HttpsError("invalid-argument", "Enter a valid work date.");
  }
  if (!Number.isInteger(productionMinutes) || productionMinutes < 1 || productionMinutes > 1440) {
    throw new HttpsError("invalid-argument", "Production time must be between 1 minute and 24 hours.");
  }
  if (driveUrl.protocol !== "https:" || driveUrl.hostname !== "drive.google.com" || driveLink.length > 2000) {
    throw new HttpsError("invalid-argument", "Enter a valid Google Drive HTTPS link.");
  }
  if (notes.length > 1000) throw new HttpsError("invalid-argument", "Work summary must be 1,000 characters or fewer.");
  return { workDate, productionMinutes, driveLink, notes };
}

function toClientRecord(snapshot) {
  const value = snapshot.data();
  return {
    id: snapshot.id,
    workDate: value.workDate,
    name: value.name,
    email: value.email,
    phoneNumber: value.phoneNumber,
    productionMinutes: value.productionMinutes,
    deductedMinutes: value.deductedMinutes,
    suspendedMinutes: value.suspendedMinutes,
    bannedMinutes: value.bannedMinutes,
    nonPayableMinutes: value.nonPayableMinutes,
    payableMinutes: value.payableMinutes,
    salary: value.salary,
    driveLink: value.driveLink,
    notes: value.notes,
    payrollNote: value.payrollNote,
    sheetSyncStatus: value.sheetSyncStatus
  };
}

function normalizePhone(value) {
  return String(value || "").replace(/[\s()-]/g, "");
}

function decoyLoginAlias(identifier) {
  const digest = createHash("sha256").update(identifier.toLowerCase()).digest("hex").slice(0, 40);
  return `lookup${digest}@login.detonix.invalid`;
}

function escapedText(value) {
  const stringValue = String(value ?? "");
  return /^[=+\-@]/.test(stringValue) ? `'${stringValue}` : stringValue;
}

function isoDate(value) {
  if (value instanceof Timestamp) return value.toDate().toISOString();
  return value ? new Date(value).toISOString() : "";
}

function reportRow(reportId, report) {
  return [
    reportId,
    isoDate(report.createdAt) || new Date().toISOString(),
    report.workDate,
    escapedText(report.name),
    escapedText(report.email),
    escapedText(report.phoneNumber),
    report.productionMinutes / 60,
    report.productionMinutes,
    report.deductedMinutes / 60,
    report.suspendedMinutes / 60,
    report.bannedMinutes / 60,
    report.nonPayableMinutes / 60,
    report.payableMinutes / 60,
    report.hourlyRate,
    report.salary,
    escapedText(report.driveLink),
    escapedText(report.notes),
    escapedText(report.payrollNote),
    report.sheetSyncStatus
  ];
}

function credentialRow(requestId, entry) {
  return [
    requestId,
    entry.employeeId || "",
    escapedText(entry.name),
    escapedText(entry.contactEmail),
    escapedText(entry.phone),
    entry.status,
    isoDate(entry.requestedAt),
    isoDate(entry.approvedAt),
    entry.loginAlias || "",
    entry.sheetSyncStatus
  ];
}

async function getSheetsAccessToken() {
  const spreadsheetId = SHEET_ID.value();
  if (!spreadsheetId) throw new Error("Missing SHEET_ID deployment parameter.");
  const metadataResponse = await fetch(
    "http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token",
    { headers: { "Metadata-Flavor": "Google" } }
  );
  if (!metadataResponse.ok) throw new Error(`Google service token request failed (${metadataResponse.status}).`);
  const { access_token: accessToken } = await metadataResponse.json();
  return { spreadsheetId, accessToken };
}

async function ensureSheetTab(tabName) {
  const { spreadsheetId, accessToken } = await getSheetsAccessToken();
  const baseUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}`;
  const metadataResponse = await fetch(`${baseUrl}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!metadataResponse.ok) {
    throw new Error(`Google Sheets metadata request failed (${metadataResponse.status}).`);
  }
  const metadata = await metadataResponse.json();
  if ((metadata.sheets || []).some((sheet) => sheet.properties?.title === tabName)) return;
  const createResponse = await fetch(`${baseUrl}:batchUpdate`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ requests: [{ addSheet: { properties: { title: tabName } } }] })
  });
  if (createResponse.ok) return;
  const detail = await createResponse.text();
  const verifyResponse = await fetch(`${baseUrl}?fields=sheets.properties.title`, {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!verifyResponse.ok ||
      !(await verifyResponse.json()).sheets?.some((sheet) => sheet.properties?.title === tabName)) {
    throw new Error(`Could not create Google Sheet tab "${tabName}" (${createResponse.status}): ${detail.slice(0, 300)}`);
  }
}

async function sheetsRequest(range, options = {}) {
  const { spreadsheetId, accessToken } = await getSheetsAccessToken();
  const encodedRange = encodeURIComponent(range);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodedRange}${options.append ? ":append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS" : options.update ? "?valueInputOption=USER_ENTERED" : ""}`;
  const response = await fetch(url, {
    method: options.append ? "POST" : options.update ? "PUT" : "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(options.values ? { "Content-Type": "application/json" } : {})
    },
    ...(options.values ? { body: JSON.stringify({ majorDimension: "ROWS", values: options.values }) } : {})
  });
  if (!response.ok) {
    const detail = await response.text();
    throw new Error(`Google Sheets API request failed (${response.status}): ${detail.slice(0, 300)}`);
  }
  return response.status === 204 ? {} : response.json();
}

async function ensureSheetHeaders(tabName, headers) {
  await ensureSheetTab(tabName);
  const endColumn = String.fromCharCode(64 + headers.length);
  const headerRange = `'${tabName.replace(/'/g, "''")}'!A1:${endColumn}1`;
  const current = await sheetsRequest(headerRange);
  if (!current.values?.length || !current.values[0]?.length) {
    await sheetsRequest(headerRange, { update: true, values: [headers] });
  } else if (current.values[0].join("|") !== headers.join("|")) {
    throw new Error(`The first row of the "${tabName}" tab does not match its Detonix template.`);
  }
}

async function upsertSheetRow(tabName, rowId, values) {
  const tab = `'${tabName.replace(/'/g, "''")}'`;
  const existing = await sheetsRequest(`${tab}!A2:A`);
  const rowIndex = (existing.values || []).findIndex((row) => row[0] === rowId);
  if (rowIndex >= 0) {
    const sheetRow = rowIndex + 2;
    const endColumn = String.fromCharCode(64 + values.length);
    await sheetsRequest(`${tab}!A${sheetRow}:${endColumn}${sheetRow}`, {
      update: true,
      values: [values]
    });
  } else {
    await sheetsRequest(`${tab}!A:${String.fromCharCode(64 + values.length)}`, {
      append: true,
      values: [values]
    });
  }
}

async function writeReportToSheet(reportId, report) {
  const tab = SHEET_TAB.value();
  await ensureSheetHeaders(tab, SHEET_HEADERS);
  await upsertSheetRow(tab, reportId, reportRow(reportId, report));
}

async function writeCredentialToSheet(requestId, entry) {
  const tab = CREDENTIALS_TAB.value();
  await ensureSheetHeaders(tab, CREDENTIALS_HEADERS);
  await upsertSheetRow(tab, requestId, credentialRow(requestId, entry));
}

async function syncCredentialEntry(requestId, attempts = 0) {
  const ref = db.collection("accessRequests").doc(requestId);
  const lockToken = `${Date.now()}-${makeEmployeeId()}`;
  const version = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) return null;
    const entry = snapshot.data();
    if (entry.credentialSyncLockUntil && entry.credentialSyncLockUntil.toMillis() > Date.now()) return null;
    transaction.update(ref, {
      credentialSyncLockToken: lockToken,
      credentialSyncLockUntil: Timestamp.fromMillis(Date.now() + 120000)
    });
    return entry.credentialSyncVersion || 1;
  });
  if (version === null) return false;
  try {
    const snapshot = await ref.get();
    if (!snapshot.exists) return false;
    await writeCredentialToSheet(requestId, snapshot.data());
    let changedDuringSync = false;
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      if (!current.exists) return;
      changedDuringSync = (current.data().credentialSyncVersion || 1) !== version;
      transaction.update(ref, {
        sheetSyncStatus: changedDuringSync ? "pending" : "synced",
        sheetSyncError: FieldValue.delete(),
        credentialSyncLockToken: FieldValue.delete(),
        credentialSyncLockUntil: FieldValue.delete()
      });
    });
    if (changedDuringSync) {
      return attempts < 2 ? syncCredentialEntry(requestId, attempts + 1) : false;
    }
    return true;
  } catch (error) {
    logger.error("Detonix credential request could not sync to Google Sheets", { requestId, error: error.message });
    await ref.update({
      sheetSyncStatus: "failed",
      sheetSyncError: String(error.message || "Unknown credentials Sheet sync error").slice(0, 300),
      credentialSyncLockToken: FieldValue.delete(),
      credentialSyncLockUntil: FieldValue.delete()
    });
    return false;
  }
}

async function syncReport(reportId, attempts = 0) {
  const ref = db.collection("reports").doc(reportId);
  const lockToken = `${Date.now()}-${Math.random()}`;
  const report = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new Error("Report no longer exists.");
    const data = snapshot.data();
    if (data.syncLockUntil && data.syncLockUntil.toMillis() > Date.now()) return null;
    transaction.update(ref, {
      syncLockUntil: Timestamp.fromMillis(Date.now() + 120000),
      syncLockToken: lockToken
    });
    return { version: data.version || 1, id: snapshot.id };
  });
  if (!report) return false;

  try {
    const latest = await ref.get();
    const sheetRecord = { ...latest.data(), sheetSyncStatus: "synced" };
    await writeReportToSheet(reportId, sheetRecord);
    let changedDuringSync = false;
    await db.runTransaction(async (transaction) => {
      const current = await transaction.get(ref);
      if (!current.exists) throw new Error("Report no longer exists.");
      const currentData = current.data();
      changedDuringSync = (currentData.version || 1) !== report.version;
      transaction.update(ref, {
        sheetSyncStatus: changedDuringSync ? "pending" : "synced",
        sheetSyncError: FieldValue.delete(),
        syncLockToken: FieldValue.delete(),
        syncLockUntil: FieldValue.delete()
      });
    });
    if (changedDuringSync) return attempts < 2 ? syncReport(reportId, attempts + 1) : false;
    return true;
  } catch (error) {
    logger.error("Detonix report could not sync to Google Sheets", { reportId, error: error.message });
    await ref.update({
      sheetSyncStatus: "failed",
      sheetSyncError: String(error.message || "Unknown Sheet sync error").slice(0, 300),
      syncLockToken: FieldValue.delete(),
      syncLockUntil: FieldValue.delete()
    });
    return false;
  }
}

exports.submitProductionReport = onCall(async (request) => {
  const identity = await requireAuthenticated(request);
  const profileSnapshot = await db.collection("employees").doc(identity.uid).get();
  if (!profileSnapshot.exists || profileSnapshot.data().active !== true) {
    throw new HttpsError("permission-denied", "This employee account is not active.");
  }
  const profile = profileSnapshot.data();
  const input = validateReport(request.data || {});
  const rate = Number(RATE.value());
  if (!Number.isFinite(rate) || rate <= 0) throw new HttpsError("internal", "The payroll rate is not configured correctly.");
  const payroll = calculatePayroll(input.productionMinutes, 0, 0, 0);
  const ref = db.collection("reports").doc();
  const report = {
    uid: identity.uid,
    workDate: input.workDate,
    name: profile.name,
    email: profile.contactEmail || "",
    phoneNumber: profile.phone || "",
    productionMinutes: input.productionMinutes,
    deductedMinutes: 0,
    suspendedMinutes: 0,
    bannedMinutes: 0,
    ...payroll,
    hourlyRate: rate,
    salary: Math.round((input.productionMinutes / 60) * rate * 100) / 100,
    driveLink: input.driveLink,
    notes: input.notes,
    payrollNote: "",
    sheetSyncStatus: "pending",
    version: 1,
    createdAt: FieldValue.serverTimestamp()
  };
  await ref.set(report);
  const sheetSynced = await syncReport(ref.id);
  return { reportId: ref.id, sheetSynced };
});

exports.getMyReports = onCall(async (request) => {
  const identity = await requireAuthenticated(request);
  const profile = await db.collection("employees").doc(identity.uid).get();
  if (!profile.exists || profile.data().active !== true) {
    throw new HttpsError("permission-denied", "This employee account is not active.");
  }
  const [snapshot, user] = await Promise.all([
    db.collection("reports").where("uid", "==", identity.uid).orderBy("workDate", "desc").limit(500).get(),
    getAuth().getUser(identity.uid)
  ]);
  const reports = snapshot.docs.map(toClientRecord).sort((a, b) => b.workDate.localeCompare(a.workDate));
  return { reports, isAdmin: user.customClaims?.admin === true };
});

exports.getMyProfile = onCall(async (request) => {
  const identity = await requireAuthenticated(request);
  const snapshot = await db.collection("employees").doc(identity.uid).get();
  if (!snapshot.exists || snapshot.data().active !== true) {
    throw new HttpsError("permission-denied", "This employee account is not active.");
  }
  const profile = snapshot.data();
  return { name: profile.name, employeeId: profile.employeeId };
});

exports.resolveEmployeeLogin = onCall(async (request) => {
  await enforceRateLimit(request, "resolve-login", 30, 60_000);
  const identifier = String(request.data?.identifier || "").trim();
  if (!identifier || identifier.length > 254) {
    return { loginAlias: decoyLoginAlias(identifier) };
  }
  const email = identifier.toLowerCase();
  const phone = normalizePhone(identifier);
  let matches = [];
  if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const snapshot = await db.collection("employees").where("contactEmail", "==", email).limit(2).get();
    matches = snapshot.docs.filter((document) => document.data().active === true);
  } else if (/^\+?[0-9]{8,15}$/.test(phone)) {
    const snapshot = await db.collection("employees").where("phone", "==", phone).limit(2).get();
    matches = snapshot.docs.filter((document) => document.data().active === true);
  }
  if (matches.length !== 1) return { loginAlias: decoyLoginAlias(identifier) };
  return { loginAlias: employeeLoginEmail(matches[0].data().employeeId) };
});

exports.requestEmployeeAccess = onCall(async (request) => {
  await enforceRateLimit(request, "request-access", 5, 60 * 60_000);
  const data = request.data || {};
  const name = String(data.name || "").trim();
  const contactEmail = String(data.contactEmail || "").trim().toLowerCase();
  const phone = normalizePhone(data.phone);
  if (!name || name.length > 100) {
    throw new HttpsError("invalid-argument", "Enter your name (up to 100 characters).");
  }
  if (contactEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail)) {
    throw new HttpsError("invalid-argument", "Enter a valid contact email.");
  }
  if (!/^\+?[0-9]{8,15}$/.test(phone)) {
    throw new HttpsError("invalid-argument", "Enter a valid mobile number.");
  }
  const requestId = createHash("sha256").update(`${contactEmail}|${phone}`).digest("hex");
  const ref = db.collection("accessRequests").doc(requestId);
  const created = await db.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (existing.exists) {
      if (["pending", "provisioning", "approved"].includes(existing.data().status)) return false;
      transaction.delete(ref);
    }
    transaction.set(ref, {
      name,
      contactEmail,
      phone,
      status: "pending",
      requestedAt: FieldValue.serverTimestamp(),
      sheetSyncStatus: "pending",
      credentialSyncVersion: FieldValue.increment(1)
    });
    return true;
  });
  if (created) await syncCredentialEntry(requestId);
  return { accepted: true };
});

exports.getPendingAccessRequests = onCall(async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection("accessRequests")
    .where("status", "==", "pending")
    .orderBy("requestedAt", "desc")
    .limit(200)
    .get();
  return {
    requests: snapshot.docs.map((document) => {
      const entry = document.data();
      return {
        id: document.id,
        name: entry.name,
        contactEmail: entry.contactEmail,
        phone: entry.phone,
        requestedAt: isoDate(entry.requestedAt)
      };
    })
  };
});

exports.approveAccessRequest = onCall(async (request) => {
  await requireAdmin(request);
  const requestId = String(request.data?.requestId || "");
  if (!/^[a-f0-9]{64}$/.test(requestId)) {
    throw new HttpsError("invalid-argument", "A valid access request is required.");
  }
  const requestRef = db.collection("accessRequests").doc(requestId);
  const accessRequest = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(requestRef);
    if (!snapshot.exists || snapshot.data().status !== "pending") {
      throw new HttpsError("failed-precondition", "This request is no longer pending.");
    }
    transaction.update(requestRef, { status: "provisioning" });
    return snapshot.data();
  });

  const password = makeTemporaryPassword();
  let user;
  try {
    const [emailMatch, phoneMatch] = await Promise.all([
      accessRequest.contactEmail
        ? db.collection("employees").where("contactEmail", "==", accessRequest.contactEmail).limit(1).get()
        : Promise.resolve({ empty: true }),
      accessRequest.phone
        ? db.collection("employees").where("phone", "==", accessRequest.phone).limit(1).get()
        : Promise.resolve({ empty: true })
    ]);
    if (!emailMatch.empty || !phoneMatch.empty) {
      throw new HttpsError("already-exists", "This email or mobile is already linked to an employee account.");
    }
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const employeeId = makeEmployeeId();
      try {
        user = await getAuth().createUser({
          email: employeeLoginEmail(employeeId),
          password,
          displayName: accessRequest.name,
          emailVerified: false
        });
        const profile = {
          employeeId,
          name: accessRequest.name,
          contactEmail: accessRequest.contactEmail,
          phone: accessRequest.phone,
          active: true,
          role: "employee",
          createdAt: FieldValue.serverTimestamp()
        };
        await getAuth().setCustomUserClaims(user.uid, { employeeId });
        await db.collection("employees").doc(user.uid).set(profile);
        await requestRef.update({
          status: "approved",
          employeeId,
          employeeUid: user.uid,
          loginAlias: employeeLoginEmail(employeeId),
          approvedAt: FieldValue.serverTimestamp(),
          approvedBy: request.auth.uid,
          sheetSyncStatus: "pending",
          credentialSyncVersion: FieldValue.increment(1)
        });
        const sheetSynced = await syncCredentialEntry(requestId);
        logger.info("Detonix access request approved", { employeeId, approvedBy: request.auth.uid });
        return { employeeId, password, name: accessRequest.name, sheetSynced };
      } catch (error) {
        if (error.code === "auth/email-already-exists") continue;
        throw error;
      }
    }
    throw new Error("Could not generate an unused employee ID.");
  } catch (error) {
    if (user) {
      await db.collection("employees").doc(user.uid).delete().catch((cleanupError) => {
        logger.error("Could not clean up incomplete employee profile", { uid: user.uid, error: cleanupError.message });
      });
      await getAuth().deleteUser(user.uid).catch((cleanupError) => {
        logger.error("Could not clean up incomplete employee auth account", { uid: user.uid, error: cleanupError.message });
      });
    }
    await requestRef.update({ status: "pending" }).catch((updateError) => {
      logger.error("Could not reopen failed access request", { requestId, error: updateError.message });
    });
    if (error instanceof HttpsError) throw error;
    logger.error("Detonix account provisioning failed", { requestId, error: error.message });
    throw new HttpsError("internal", "Could not provision this account. The request remains available to retry.");
  }
});

exports.rejectAccessRequest = onCall(async (request) => {
  await requireAdmin(request);
  const requestId = String(request.data?.requestId || "");
  if (!/^[a-f0-9]{64}$/.test(requestId)) {
    throw new HttpsError("invalid-argument", "A valid access request is required.");
  }
  const ref = db.collection("accessRequests").doc(requestId);
  const result = await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists || snapshot.data().status !== "pending") {
      throw new HttpsError("failed-precondition", "This request is no longer pending.");
    }
    transaction.update(ref, {
      status: "rejected",
      rejectedAt: FieldValue.serverTimestamp(),
      rejectedBy: request.auth.uid,
      sheetSyncStatus: "pending",
      credentialSyncVersion: FieldValue.increment(1)
    });
    return true;
  });
  const sheetSynced = await syncCredentialEntry(requestId);
  return { rejected: result, sheetSynced };
});

exports.getAdminEmployees = onCall(async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection("employees").orderBy("createdAt", "desc").limit(1000).get();
  return {
    employees: snapshot.docs.filter((document) => document.data().role === "employee").map((document) => {
      const profile = document.data();
      return {
        uid: document.id,
        employeeId: profile.employeeId,
        name: profile.name,
        contactEmail: profile.contactEmail || "",
        phone: profile.phone || "",
        active: profile.active === true
      };
    })
  };
});

exports.resetEmployeePassword = onCall(async (request) => {
  await requireAdmin(request);
  const uid = String(request.data?.uid || "");
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(uid)) {
    throw new HttpsError("invalid-argument", "A valid employee account is required.");
  }
  const profileRef = db.collection("employees").doc(uid);
  const profileSnapshot = await profileRef.get();
  if (!profileSnapshot.exists || profileSnapshot.data().active !== true ||
      profileSnapshot.data().role !== "employee") {
    throw new HttpsError("not-found", "Active employee account not found.");
  }
  const profile = profileSnapshot.data();
  const password = makeTemporaryPassword();
  await getAuth().updateUser(uid, { password });
  await getAuth().revokeRefreshTokens(uid);
  logger.info("Detonix employee password reset", { employeeId: profile.employeeId, resetBy: request.auth.uid });
  return { employeeId: profile.employeeId, password };
});

exports.getAdminReports = onCall(async (request) => {
  await requireAdmin(request);
  const snapshot = await db.collection("reports").orderBy("workDate", "desc").limit(1000).get();
  const reports = snapshot.docs.map(toClientRecord).sort((a, b) => b.workDate.localeCompare(a.workDate));
  return { reports };
});

exports.updatePayrollAdjustment = onCall(async (request) => {
  await requireAdmin(request);
  const data = request.data || {};
  const reportId = String(data.reportId || "");
  if (!/^[A-Za-z0-9_-]{10,80}$/.test(reportId)) {
    throw new HttpsError("invalid-argument", "A valid report ID is required.");
  }
  const adjustments = {
    deductedMinutes: Number(data.deductedMinutes),
    suspendedMinutes: Number(data.suspendedMinutes),
    bannedMinutes: Number(data.bannedMinutes)
  };
  if (!Object.values(adjustments).every((amount) => Number.isInteger(amount) && amount >= 0)) {
    throw new HttpsError("invalid-argument", "Adjustment amounts must be non-negative whole minutes.");
  }
  const payrollNote = String(data.payrollNote || "").trim();
  if (payrollNote.length > 500) throw new HttpsError("invalid-argument", "Payroll note must be 500 characters or fewer.");

  const ref = db.collection("reports").doc(reportId);
  await db.runTransaction(async (transaction) => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new HttpsError("not-found", "Report not found.");
    const current = snapshot.data();
    let payroll;
    try {
      payroll = calculatePayroll(
        current.productionMinutes,
        adjustments.deductedMinutes,
        adjustments.suspendedMinutes,
        adjustments.bannedMinutes
      );
    } catch (error) {
      throw new HttpsError("invalid-argument", error.message);
    }
    const rate = Number(RATE.value());
    transaction.update(ref, {
      ...adjustments,
      ...payroll,
      hourlyRate: rate,
      salary: Math.round((payroll.payableMinutes / 60) * rate * 100) / 100,
      payrollNote,
      sheetSyncStatus: "pending",
      version: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  const sheetSynced = await syncReport(reportId);
  return { sheetSynced };
});

exports.syncPendingReports = onCall(async (request) => {
  await requireAdmin(request);
  const [snapshot, credentialSnapshot] = await Promise.all([
    db.collection("reports").where("sheetSyncStatus", "in", ["pending", "failed"]).limit(100).get(),
    db.collection("accessRequests").where("sheetSyncStatus", "in", ["pending", "failed"]).limit(100).get()
  ]);
  let synced = 0;
  let failed = 0;
  for (const document of snapshot.docs) {
    if (await syncReport(document.id)) synced += 1;
    else failed += 1;
  }
  for (const document of credentialSnapshot.docs) {
    if (await syncCredentialEntry(document.id)) synced += 1;
    else failed += 1;
  }
  return { synced, failed };
});

exports.syncGoogleSheetsEveryMinute = onSchedule("every 1 minutes", async () => {
  const [pendingReports, pendingCredentials] = await Promise.all([
    db.collection("reports").where("sheetSyncStatus", "in", ["pending", "failed"]).limit(100).get(),
    db.collection("accessRequests").where("sheetSyncStatus", "in", ["pending", "failed"]).limit(100).get()
  ]);
  let synced = 0;
  let failed = 0;
  for (const document of pendingReports.docs) {
    if (await syncReport(document.id)) synced += 1;
    else failed += 1;
  }
  for (const document of pendingCredentials.docs) {
    if (await syncCredentialEntry(document.id)) synced += 1;
    else failed += 1;
  }
  logger.info("Scheduled Detonix Sheet sync finished", {
    reportCandidates: pendingReports.size,
    credentialCandidates: pendingCredentials.size,
    synced,
    failed
  });
});
