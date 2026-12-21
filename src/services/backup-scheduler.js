import {
  pruneBackups,
  readBackupSchedule,
  readLauncherResult,
  submitSystemCommand,
  writeBackupSchedule,
} from "../management.js";
import { BackupDriveService } from "./backup-drive.service.js";

const pad = (value) => String(value).padStart(2, "0");
const dateKey = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const scheduledKey = (date, time) => `${dateKey(date)}T${time}`;

const occursOn = (date, schedule) => {
  if (schedule.frequency === "weekly") return date.getDay() === schedule.weekday;
  if (schedule.frequency === "monthly") {
    const lastDay = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
    return date.getDate() === Math.min(schedule.monthDay, lastDay);
  }
  if (schedule.frequency === "every_n_days") {
    const dayNumber = Math.floor(new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime() / 86400000);
    return dayNumber % schedule.intervalDays === 0;
  }
  return true;
};

export const getNextBackupRun = (schedule, from = new Date()) => {
  if (!schedule.enabled) return null;
  const [hours, minutes] = schedule.time.split(":").map(Number);
  for (let offset = 0; offset <= 367; offset += 1) {
    const candidate = new Date(from.getFullYear(), from.getMonth(), from.getDate() + offset, hours, minutes, 0, 0);
    if (candidate <= from || !occursOn(candidate, schedule)) continue;
    return candidate.toISOString();
  }
  return null;
};

const checkSchedule = async () => {
  const schedule = readBackupSchedule();
  if (!schedule.enabled) return;

  if (schedule.activeCommandId) {
    const result = readLauncherResult(schedule.activeCommandId);
    if (!result || !["completed", "failed"].includes(result.state)) return;
    const updated = {
      ...schedule,
      activeCommandId: "",
      lastRunAt: new Date().toISOString(),
      lastState: result.state,
      lastMessage: result.state === "failed" ? (result.message || "Scheduled backup failed") : "Scheduled backup completed",
      lastBackup: result.result?.backup || result.result?.path?.split(/[\\/]/).pop() || schedule.lastBackup,
    };
    if (result.state === "completed") {
      try { pruneBackups(updated.retentionCount); } catch (error) { updated.lastMessage = `Backup completed; cleanup failed: ${error.message}`; }
      if (updated.lastBackup && BackupDriveService.status().enabled) {
        try {
          await BackupDriveService.upload(updated.lastBackup);
          updated.lastMessage = "Scheduled backup completed and uploaded to Google Drive";
        } catch (error) {
          updated.lastMessage = `Backup completed; Google Drive upload failed: ${error.message}`;
        }
      }
    }
    writeBackupSchedule(updated);
    return;
  }

  const now = new Date();
  const key = scheduledKey(now, schedule.time);
  if (!occursOn(now, schedule) || now.getHours() !== Number(schedule.time.slice(0, 2))
    || now.getMinutes() !== Number(schedule.time.slice(3, 5)) || schedule.lastScheduledKey === key) return;

  try {
    const command = submitSystemCommand("backup");
    writeBackupSchedule({
      ...schedule,
      lastScheduledKey: key,
      activeCommandId: command.id,
      lastState: "running",
      lastMessage: "Scheduled backup is running",
    });
  } catch (error) {
    writeBackupSchedule({
      ...schedule,
      lastScheduledKey: key,
      lastRunAt: now.toISOString(),
      lastState: "failed",
      lastMessage: error.message || "Could not start scheduled backup",
    });
  }
};

let timer;
let checking = false;
export const startBackupScheduler = () => {
  if (timer) return;
  timer = setInterval(async () => {
    if (checking) return;
    checking = true;
    try { await checkSchedule(); } catch (error) { console.error("Backup scheduler error:", error); }
    finally { checking = false; }
  }, 10000);
  timer.unref?.();
  void checkSchedule().catch((error) => console.error("Backup scheduler startup error:", error));
};
