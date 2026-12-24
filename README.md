# Detonix employee time and payroll portal

This package changes the account flow to **administrator-approved employee credentials**. Anyone can submit an access request with their name, email, and mobile; no account or password exists until an administrator approves. The server then generates a unique employee ID and memorable random temporary password. The employee can sign in using the issued ID, approved contact email, or approved mobile number with that password.

The employee signs in with that ID and password, submits production reports, and sees only their own report history and salary. Admin-only screens generate accounts and edit the separate deducted, suspended, and banned hour fields. Server-side Google Sheet sync records the payroll calculations.

**Rate:** ₹100 per payable hour, configured in the backend and recorded in the private Google Sheet. It is intentionally not displayed anywhere in the website or its preview. Salary amounts are displayed in rupees.

Reports sync to Google Sheets immediately after submit or an admin payroll edit. A scheduled backend job retries failed report and access-request syncs every minute, and an open website refreshes its account data every minute (successful form actions refresh immediately).

## Files

- `index.html`, `styles.css`, `app.js`, `firebase-config.js` — responsive Detonix website and employee/admin screens.
- `fonts/DESIGNER.otf` — the supplied font, used only inside the visual Detonix watermark, not as the website's text font.
- The inline SVG watermark on the front page and preview uses that font as an image-style background mark.
- `functions/` — server-generated IDs/passwords, account-scoped report access, payroll, and Sheets integration.
- `firestore.rules` — denies direct employee database writes and limits direct reads by account ID.
- `functions/scripts/create-admin.js` — one-time first administrator provisioner; it prints a generated admin ID/password rather than asking you to invent them.
- `preview.html` — static design preview with fictional sample records. It is excluded from production hosting.
- `sheet-template/Reports.csv` — exact payroll Sheet columns.
- `ANTIGRAVITY_READ_ONLY_PROMPT.md` — read-only Antigravity handoff prompt.

## What is and is not automated

After you connect the Google/Firebase project and bootstrap the first administrator, a person can request access from the login page with a name, contact email, and mobile. The request is written to the **Credentials** tab. An admin reviews and approves it inside the website. Approval creates a Firebase account, unique employee ID, and a memorable one-time password. The website shows the password once to the approver; it is never stored in Firestore or either Sheet. The admin must privately give the credentials to the correct person. Use **Generate new password** if it is forgotten; the prior password is revoked.

The first administrator and the Google Sheet still need to be attached to a Firebase project that you own. No Google account, spreadsheet ID, Firebase project, or existing GitHub repository was supplied, so this ZIP is GitHub-ready source but is not already connected, deployed, or pushed to an account. No real credentials or personal details from the reference screenshot are embedded.

## One-time setup

### 1. Firebase project

1. Create a Firebase project and register a Web app. Copy its `apiKey`, `authDomain`, `projectId`, and `appId` into `firebase-config.js`. The web API key is public Firebase configuration, not a private service credential.
2. Enable **Authentication → Sign-in method → Email/Password**. Employees do not enter an email: the backend creates an internal, non-mailbox sign-in alias for each generated employee ID.
3. Create Firestore. The deployed Functions use Admin SDK credentials and the client-side Firestore rules deny direct writes.
4. Add the final hosted domain to Firebase Authentication's authorized domains. For local preview/testing, use an HTTPS development server or Firebase Hosting; `file://` does not work with Firebase authentication.

### 2. Google Sheet

1. Create a private Google spreadsheet. The backend automatically creates the `Reports` and `Credentials` tabs and their headers on the first sync. Optionally import `sheet-template/Reports.csv` into `Reports` as the first row.
3. Enable **Google Sheets API** in the same Google Cloud project.
4. Share the spreadsheet with the Cloud Functions runtime service account as an Editor. Confirm its actual identity in Cloud Functions/Cloud Run settings before granting access. Do not share the payroll Sheet with employees.
5. Copy the spreadsheet ID from `/spreadsheets/d/<ID>/edit`; Firebase deployment prompts for `SHEET_ID`. Set `SHEET_TAB` to `Reports` and `CREDENTIALS_TAB` to `Credentials`. The application records ₹100 INR per payable hour in the **Hourly rate (INR)** column; this rate is not returned to the website.

`Reports` columns, each separate: **Report ID, Submitted at (UTC), Work date, Worker name, Worker email, Mobile number, Production hours, Production minutes, Deducted hours, Suspended hours, Banned hours, Total non-payable hours, Payable hours, Hourly rate (INR), Salary (INR), Google Drive link, Work summary, Payroll note, Sheet sync status**.

`Credentials` columns: **Request ID, Employee ID, Employee name, Contact email, Mobile number, Account status, Requested at (UTC), Approved at (UTC), Login alias, Sheet sync status**. The credentials tab deliberately has **no password column**. Never store an employee password in Sheets: anyone with spreadsheet access could use it to impersonate them. The hourly rate is written only into the private Reports Sheet; website responses never include it.

### 3. Install and deploy

Install the Firebase CLI, sign in, and select your project:

```sh
firebase login
firebase use --add
cd functions
npm install
npm test
cd ..
firebase deploy --only firestore:rules,functions,hosting
```

During deployment, provide the Sheet ID when Firebase prompts for `SHEET_ID`; defaults are `Reports` and `Credentials` for the two tabs. The included one-minute scheduled function requires Cloud Scheduler and may incur Google Cloud charges; it retries failures but cannot guarantee a successful write while Google Sheets or the network is unavailable. Set billing, Functions runtime access, and Google Sheets API permissions required by your Firebase project. Never add a service-account JSON file or private key to the website or GitHub.

### 4. Generate the first administrator credentials

From `functions/`, authenticate Google Cloud CLI Application Default Credentials using an account allowed to administer Firebase Authentication and Firestore:

```sh
gcloud auth application-default login
GOOGLE_CLOUD_PROJECT=YOUR_FIREBASE_PROJECT_ID npm run create-admin -- "Detonix Admin"
```

The command generates a `DX-` ID with 12 random hexadecimal characters and a strong temporary password, creates the administrator account/profile, and prints both once. Store/share those credentials privately. Sign in at the deployed site. Admin privileges come from a server-side Firebase custom claim; employees cannot self-assign this role. Password resets invalidate active refresh tokens; the server rejects an older sign-in token as well. If the admin loses their password, an authorized project operator can run this bootstrap command again to create another admin.

## Daily operation

1. The person requests access with their name, email, and mobile. Those values are contact claims, not proof of identity. The public request endpoint applies a per-IP rate limit.
2. Admin verifies the requester independently and selects **Approve & issue login** in the admin portal. The server creates the account and returns the employee ID and one-time passphrase once. Privately deliver it to the verified employee; never paste it into either Sheet.
3. Employee signs in using that ID/password and submits date, production hours/minutes, Google Drive link, and optional work summary.
4. That employee sees only their own entries. They can sign in using their employee ID, approved contact email, or approved mobile number. Admin can reset the password, review all reports, and set deducted, suspended, or banned hours.
5. Salary syncs to the private Reports tab. Employee UI shows salary in ₹ but never displays the hourly rate. Keep both tabs admin-private. Review/approve requests in the signed-in admin portal; typing `Approved` into the Sheet does not provision an account.

**Payroll formula**

```text
payable minutes = production minutes - deducted minutes - suspended minutes - banned minutes
salary (INR) = payable minutes / 60 * ₹100
```

Adjustments are entered in quarter-hour increments. The combined amounts cannot exceed reported production time, so payable time and salary never go below zero. Salaries are gross estimates, not payslips or tax calculations; check local payroll and employment rules before using adjustments for compensation.

Reports and credential requests are first saved to the private database and synced promptly to their separate Sheet tabs. A background scheduler retries failed or pending rows every minute; the admin can also use **Retry Sheet sync**. The open website refreshes its signed-in account view every minute. Row/request IDs make retries update an existing row instead of duplicate it. One-minute automatic retry is not a hard real-time guarantee; Sheets/API availability and Google quotas still apply.

## Preview and tests

- Open `preview.html` through an HTTPS host or local web server for the animated dashboard mock with fictional data; it is not deployed with Firebase Hosting.
- `index.html` is the actual application and requires Firebase config and backend deployment.
- Run payroll tests with `cd functions && npm test`.
- Before sharing, test two generated employee accounts, verify they cannot access each other's reports, confirm only admins can create/reset accounts and edit deductions, and test successful and failed Sheet sync.
