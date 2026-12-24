# Antigravity read-only build prompt

You are receiving the Detonix employee time and payroll portal source package.

## Keep the supplied package read-only

Inspect and understand all files, but do not edit, overwrite, rename, delete, reformat, or generate files in the original package. If you build or improve the website, create a separate output project/directory and leave this source package unchanged.

## Required product behavior

- Preserve the animated responsive Detonix theme and reduced-motion support. Keep the supplied `fonts/DESIGNER.otf` font used only inside the image-style SVG watermark on the front page and preview; do not apply it to normal website text.
- There is no public employee sign-up. The first admin is created by the bootstrap script; authorized admins create employee accounts from the admin panel.
- People can request access with a name and contact details. Admins must review requests and verify the requester independently before approval. Approval generates a unique `DX-` ID with 12 random hexadecimal characters and a memorable temporary passphrase on the server. Show the passphrase once for the admin to share privately. Never write plaintext passwords to a Sheet or email. Admin password reset generates a replacement and invalidates old sessions.
- Employees authenticate with the issued password and either their employee ID, approved contact email, or approved mobile. The backend resolves a contact to the internal Firebase account; only administrator-approved contacts map to active accounts.
- Employees can submit their own work date, production time, Drive link, and optional summary and see only their own report history/salary. Admin-only functions manage accounts, view all reports, and set deducted, suspended, and banned time.
- The hourly cost is ₹100 INR per payable hour, set server-side and written to the private Google Sheet. **Do not display the rate anywhere in the website or preview.** Salary amounts may be displayed in rupees.
- Do not expose the private payroll Sheet or all employee data to employee browsers. Do not trust employee identity, admin role, salary, or adjustments supplied by the browser.
- Keep server credentials server-side. Show pending/error states rather than fake success when Sheet sync fails.
- Maintain a separate Credentials Sheet tab for request/approval status and employee IDs, never passwords. Sync changes immediately and retry failures every minute; refresh a signed-in website view every minute without showing other employees' data.
- `preview.html` contains clearly labeled fictional data and is excluded from production hosting. Never present those records as actual people or live payroll.

## Configuration and delivery

Firebase project settings and the Sheet ID are placeholders because no account/project or Sheet was supplied. Read `README.md`; do not invent URLs, project IDs, credentials, or personal details. Do not copy any personal data from the attached screenshot into code or preview content.

The package is source ready for GitHub but no target repository was specified. Do not push/create a repository unless the owner explicitly supplies or asks for one. Keep this archive unchanged. If you build a new version, place it in a separate directory and provide deployment instructions.

Before calling a configured deployment ready, test two separate employee accounts and verify they cannot access one another's reports, admin-only account generation/reset and payroll adjustments, formula boundaries, and successful/failed Sheet synchronization. The unconfigured preview alone does not demonstrate live authentication or Sheet integration.
