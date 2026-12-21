# Google Cloud & Private Test Google Sheets Setup Guide (Phase 7E.2)

> **Important:** Use a **dedicated test Google Spreadsheet** and synthetic test users only. Never connect a production HIRAIYA spreadsheet during Phase 7E.

## Step-by-Step Setup

1. **Create or Select a Google Cloud Project:**
   - Open [Google Cloud Console](https://console.cloud.google.com/) and create a free-tier project (e.g., `hiraiya-dtr-test`). No billing account is required for Google Sheets API v4 within free quotas.
2. **Enable Google Sheets API Only:**
   - Go to **APIs & Services → Library**, search for **Google Sheets API**, and click **Enable**.
   - *Do NOT enable Google Drive API or other paid APIs.*
3. **Create a Dedicated Service Account:**
   - Go to **IAM & Admin → Service Accounts → Create Service Account**.
   - Name it `hiraiya-dtr-test-writer`.
   - **Skip project-wide IAM roles** (grant **zero** project-level Editor/Owner roles — permissions are scoped strictly to the single test spreadsheet in Step 6).
4. **Generate Service Account Credentials (JSON Key):**
   - Open the Service Account → **Keys → Add Key → Create new key → JSON**.
   - Save the downloaded JSON securely outside the Git workspace.
   - *Org-Policy Fallback:* If a Google Workspace organization policy (`iam.disableServiceAccountKeyCreation`) blocks JSON key creation, do **not** bypass it. Approved alternatives are: (a) Workload Identity Federation on the target host, or (b) a Google Apps Script Web App bridge owned by the spreadsheet owner.
5. **Create a Private Test Google Spreadsheet:**
   - Open [Google Sheets](https://sheets.google.com/) and create a new blank spreadsheet named `HIRAIYA DTR — TEST`. Keep sharing set to **Restricted**.
6. **Share ONLY This Spreadsheet with the Service Account:**
   - Click **Share**, paste the Service Account's `client_email` (`...@<project>.iam.gserviceaccount.com`), grant **Editor** access, uncheck "Notify people", and click **Share**.
   - **Never share this spreadsheet with intern accounts.**
7. **Copy the Spreadsheet ID:**
   - From `https://docs.google.com/spreadsheets/d/<SPREADSHEET_ID>/edit`, copy `<SPREADSHEET_ID>`.
8. **Configure Local Environment (`apps/web/.env.local`):**
   - Copy values from `.env.example` into `apps/web/.env.local` (never commit):
     - `GOOGLE_SHEETS_SPREADSHEET_ID=<SPREADSHEET_ID>`
     - `GOOGLE_SERVICE_ACCOUNT_EMAIL=<client_email>`
     - `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY="<private_key with \n escaped>"`
     - `SINGLE_INSTANCE_WRITER_MODE=true`
9. **Preview & Initialize the 7-Tab Schema:**
   - Safe dry-run preview (makes zero edits):
     ```powershell
     npm run sheets:init --workspace=@hiraiya/web
     ```
   - Apply schema + synthetic test fixtures (requires explicit safety flag):
     ```powershell
     $env:ALLOW_TEST_SHEET_INIT="true"; npm run sheets:init --workspace=@hiraiya/web -- --apply --seed-test-data; Remove-Item Env:ALLOW_TEST_SHEET_INIT
     ```
10. **Verify Spreadsheet Access:**
    - Confirm all 7 tabs (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`) appear with exact headers and synthetic test rows.
11. **Credential Rotation & Revocation:**
    - To rotate or revoke: in Google Cloud Console → Service Account → **Keys**, create a new key, update `.env.local`, verify `/api/health`, then **Delete** the old key. Remove the Service Account from the spreadsheet Share dialog when decommissioning the test sheet.
