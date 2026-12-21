import fs from "node:fs";
import { validateLicense } from "../license.js";
import { checkForUpdate } from "../updates.js";
import {
  getBackupPath,
  listBackups,
  readBackupSchedule,
  readLauncherLog,
  readLauncherResult,
  submitSystemCommand,
  stageRestoreUpload,
  writeBackupSchedule,
} from "../management.js";
import { getNextBackupRun } from "./backup-scheduler.js";
import { BackupDriveService } from "./backup-drive.service.js";

const APP_VERSION = process.env.APP_VERSION || "0.0.0";

export const SystemService = {
  async status() {
    const update = await checkForUpdate();
    const databaseStats = fs.statSync(process.env.DATABASE_PATH || "./textradeos.sqlite");
    return {
      version: APP_VERSION,
      license: validateLicense(),
      update,
      databaseSize: databaseStats.size,
      backups: listBackups(),
      backupSchedule: {
        ...readBackupSchedule(),
        nextRunAt: getNextBackupRun(readBackupSchedule()),
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Server local time",
      },
      backupDrive: BackupDriveService.status(),
    };
  },

  diagnostics() {
    const databasePath = process.env.DATABASE_PATH || "./textradeos.sqlite";
    return {
      generatedAt: new Date().toISOString(),
      version: APP_VERSION,
      node: process.version,
      platform: process.platform,
      license: validateLicense(),
      database: {
        path: databasePath,
        size: fs.existsSync(databasePath) ? fs.statSync(databasePath).size : 0,
      },
      backups: listBackups(),
      launcherLog: readLauncherLog(),
    };
  },

  backupPath(name) {
    return getBackupPath(name);
  },

  updateBackupSchedule(input) {
    const frequency = String(input?.frequency || "daily");
    const time = String(input?.time || "");
    const intervalDays = Number(input?.intervalDays || 1);
    const weekday = Number(input?.weekday ?? 1);
    const monthDay = Number(input?.monthDay ?? 1);
    const retentionCount = Number(input?.retentionCount || 10);
    if (!["daily", "weekly", "monthly", "every_n_days"].includes(frequency)) {
      const error = new Error("Choose a valid backup frequency"); error.status = 400; throw error;
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) {
      const error = new Error("Choose a valid backup time"); error.status = 400; throw error;
    }
    if (!Number.isInteger(intervalDays) || intervalDays < 1 || intervalDays > 365
      || !Number.isInteger(weekday) || weekday < 0 || weekday > 6
      || !Number.isInteger(monthDay) || monthDay < 1 || monthDay > 31
      || !Number.isInteger(retentionCount) || retentionCount < 1 || retentionCount > 10) {
      const error = new Error("One or more schedule settings are out of range"); error.status = 400; throw error;
    }
    const current = readBackupSchedule();
    const updated = writeBackupSchedule({
      ...current,
      enabled: Boolean(input?.enabled),
      frequency,
      time,
      intervalDays,
      weekday,
      monthDay,
      retentionCount,
    });
    return { ...updated, nextRunAt: getNextBackupRun(updated) };
  },

  updateBackupDrive(input) { return BackupDriveService.save(input); },
  verifyBackupDrive() { return BackupDriveService.verify(); },
  uploadBackupToDrive(name) { return BackupDriveService.upload(name); },

  async stageRestore(req, fileName) {
    return stageRestoreUpload(req, fileName);
  },

  submitRestoreUpload(upload) {
    return submitSystemCommand("restore-upload", upload);
  },

  submitCommand(type, backup) {
    const allowed = new Set(["backup", "restore", "firewall"]);
    if (!allowed.has(type)) {
      const error = new Error("Unsupported system operation");
      error.status = 400;
      throw error;
    }
    if (type === "restore" && !/^textradeos-\d{8}-\d{6}\.sqlite$/i.test(String(backup || ""))) {
      const error = new Error("Select a valid backup");
      error.status = 400;
      throw error;
    }
    return submitSystemCommand(type, type === "restore" ? { backup } : {});
  },

  commandStatus(id) {
    return readLauncherResult(id) || { id, state: "pending" };
  },
};
