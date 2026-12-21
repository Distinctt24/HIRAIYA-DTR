# HIRAIYA — Backup & Restoration Runbook (Google Apps Script)

**Date:** December 21, 2026  
**Budget Target:** PHP 0 additional software cost  
**Deployment Status:** **DOCUMENTED & READY FOR PHASE 10 PROVISIONING (NOT YET DEPLOYED TO LIVE DRIVE)**

---

## 1. Nightly Private Backup Script (Google Apps Script Proposal)
Deploy as a bound or standalone Apps Script owned by the designated HIRAIYA Operations Google account with a time-driven daily trigger (`02:00 Asia/Manila`):

```javascript
/**
 * HIRAIYA DTR Nightly Private Backup (Google Apps Script)
 * Copies the authoritative production spreadsheet into a restricted private Drive folder
 * and prunes backups older than 30 days.
 */
function runNightlyDtrBackup() {
  var SOURCE_SHEET_ID = PropertiesService.getScriptProperties().getProperty("PROD_SPREADSHEET_ID");
  var BACKUP_FOLDER_ID = PropertiesService.getScriptProperties().getProperty("PRIVATE_BACKUP_FOLDER_ID");
  var RETENTION_DAYS = 30;

  if (!SOURCE_SHEET_ID || !BACKUP_FOLDER_ID) {
    throw new Error("Missing PROD_SPREADSHEET_ID or PRIVATE_BACKUP_FOLDER_ID script property.");
  }

  var tz = "Asia/Manila";
  var stamp = Utilities.formatDate(new Date(), tz, "yyyy-MM-dd_HHmm");
  var folder = DriveApp.getFolderById(BACKUP_FOLDER_ID);
  var copyName = "HIRAIYA_DTR_BACKUP_" + stamp;
  DriveApp.getFileById(SOURCE_SHEET_ID).makeCopy(copyName, folder);

  // Retention pruning
  var cutoffMs = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000;
  var files = folder.getFiles();
  while (files.hasNext()) {
    var f = files.next();
    if (f.getName().indexOf("HIRAIYA_DTR_BACKUP_") === 0 && f.getDateCreated().getTime() < cutoffMs) {
      f.setTrashed(true);
    }
  }
}
```

---

## 2. Access Restrictions & Retention Policy
- **Backup Folder Permissions:** Private Google Drive folder restricted exclusively to HIRAIYA Operations / Lead Administrator (never shared with interns or "Anyone with the link").
- **Retention:** 30 rolling daily snapshots + manual pre-cutover snapshot before any schema migration.

---

## 3. Restoration Runbook & Verification Checklist
1. **Pause Writers:** Stop `apps/web` and `apps/bot` (`JOEY`) so zero concurrent writes occur during restoration.
2. **Copy Backup to Staging Sheet:** Duplicate the target `HIRAIYA_DTR_BACKUP_YYYY-MM-DD_HHmm` file (never overwrite the backup itself).
3. **Verify Schema & Integrity:** Confirm all **8 required operational tabs** (`Interns`, `Attendance Sessions`, `Daily Summary`, `Internship Progress`, `Holidays`, `Correction Requests`, `Adjustment Logs`, `Admin Audit Logs`) have exact expected header rows and non-corrupted Discord snowflake strings.
4. **Cutover & Smoke Test:** Point `GOOGLE_SHEETS_SPREADSHEET_ID` to the restored spreadsheet (or restore tab contents atomically), start `apps/web`, verify `/api/health`, read-only DTR totals, and sample intern/supervisor logins before restarting `JOEY`.
5. **Phase 10 Manual Prerequisite:** Provision production Drive folder, bind GAS trigger, execute one full dry-run restore into a separate copy, and verify email failure notifications on trigger errors.
