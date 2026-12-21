import fs from "node:fs";
import { Readable } from "node:stream";
import { getBackupPath, readBackupDriveConfig, writeBackupDriveConfig } from "../management.js";

const publicConfig = (config) => ({
  enabled: config.enabled,
  connected: Boolean(config.clientId && config.clientSecret && config.refreshToken),
  folderId: config.folderId,
  lastUploadedAt: config.lastUploadedAt,
  lastUploadedFile: config.lastUploadedFile,
  lastError: config.lastError,
});

const getAccessToken = async (config) => {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      refresh_token: config.refreshToken,
      grant_type: "refresh_token",
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.access_token) throw new Error(data.error_description || data.error || "Google Drive authorization failed");
  return data.access_token;
};

export const BackupDriveService = {
  status() { return publicConfig(readBackupDriveConfig()); },

  save(input) {
    const current = readBackupDriveConfig();
    const config = {
      enabled: Boolean(input?.enabled),
      folderId: String(input?.folderId || "").trim(),
      clientId: String(input?.clientId || "").trim() || current.clientId,
      clientSecret: String(input?.clientSecret || "").trim() || current.clientSecret,
      refreshToken: String(input?.refreshToken || "").trim() || current.refreshToken,
      lastUploadedAt: current.lastUploadedAt,
      lastUploadedFile: current.lastUploadedFile,
      lastError: "",
    };
    if (config.enabled && (!config.clientId || !config.clientSecret || !config.refreshToken)) {
      const error = new Error("Add the Google OAuth client ID, client secret, and refresh token before enabling Drive upload");
      error.status = 400;
      throw error;
    }
    if (config.folderId && !/^[a-zA-Z0-9_-]{10,}$/.test(config.folderId)) {
      const error = new Error("Google Drive folder ID does not look valid"); error.status = 400; throw error;
    }
    writeBackupDriveConfig(config);
    return publicConfig(config);
  },

  async verify() {
    const config = readBackupDriveConfig();
    if (!config.clientId || !config.clientSecret || !config.refreshToken) {
      const error = new Error("Save Google OAuth credentials first"); error.status = 400; throw error;
    }
    const token = await getAccessToken(config);
    const response = await fetch("https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)", {
      headers: { Authorization: `Bearer ${token}` },
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || "Could not verify Google Drive connection");
    writeBackupDriveConfig({ ...config, lastError: "" });
    return { connected: true, account: data.user?.emailAddress || data.user?.displayName || "Google Drive" };
  },

  async upload(name) {
    const filePath = getBackupPath(name);
    if (!filePath) { const error = new Error("Backup not found on this installation"); error.status = 404; throw error; }
    const config = readBackupDriveConfig();
    if (!config.clientId || !config.clientSecret || !config.refreshToken) {
      const error = new Error("Google Drive is not connected"); error.status = 400; throw error;
    }
    try {
      const accessToken = await getAccessToken(config);
      const stats = fs.statSync(filePath);
      const metadata = { name };
      if (config.folderId) metadata.parents = [config.folderId];
      const start = await fetch("https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,name,webViewLink", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": "application/x-sqlite3",
          "X-Upload-Content-Length": String(stats.size),
        },
        body: JSON.stringify(metadata),
      });
      if (!start.ok) {
        const data = await start.json().catch(() => ({}));
        throw new Error(data.error?.message || "Google Drive could not start the backup upload");
      }
      const uploadUrl = start.headers.get("location");
      if (!uploadUrl) throw new Error("Google Drive did not return an upload URL");
      const upload = await fetch(uploadUrl, {
        method: "PUT",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/x-sqlite3", "Content-Length": String(stats.size) },
        body: Readable.toWeb(fs.createReadStream(filePath)),
        duplex: "half",
      });
      const data = await upload.json().catch(() => ({}));
      if (!upload.ok) throw new Error(data.error?.message || "Google Drive upload failed");
      const updated = writeBackupDriveConfig({ ...config, lastUploadedAt: new Date().toISOString(), lastUploadedFile: name, lastError: "" });
      return { file: name, driveFileId: data.id, driveLink: data.webViewLink || "", drive: publicConfig(updated) };
    } catch (error) {
      writeBackupDriveConfig({ ...config, lastError: error.message || "Google Drive upload failed" });
      throw error;
    }
  },
};
