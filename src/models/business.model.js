import { db } from "../db/connection.js";
import { now } from "../utils.js";

export const BusinessModel = {
  findById(id) { return db.prepare("SELECT * FROM businesses WHERE id = ?").get(id); },
  findForUser(user) { if (!user?.business_id) return null; return this.findById(user.business_id); },
  updateProfile(businessId, profile) { return db.prepare("UPDATE businesses SET name = ?, person = ?, phone = ?, email = ?, address = ?, urdu_name = ?, tax_number = ?, invoice_banner_data = ?, updated_at = ? WHERE id = ?").run(profile.name, profile.person, profile.phone, profile.email, profile.address, profile.urdu_name, profile.tax_number, JSON.stringify({ tagline: profile.tagline, logo_data: profile.logo_data, primary_color: profile.primary_color, custom_invoice_enabled: profile.custom_invoice_enabled, invoice_column_borders_enabled: profile.invoice_column_borders_enabled, invoice_dzn_column_enabled: profile.invoice_dzn_column_enabled, invoice_banner_left_transparent: profile.invoice_banner_left_transparent, invoice_table_header_light: profile.invoice_table_header_light, summary_settings: profile.summary_settings, sticker_layout: profile.sticker_layout }), now(), businessId); },
  updateReferenceData(businessId, referenceData) { return db.prepare("UPDATE businesses SET reference_data = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(referenceData), now(), businessId); },
  updateRuleData(businessId, ruleData) { return db.prepare("UPDATE businesses SET rule_data = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(ruleData), now(), businessId); },
  invoiceCounter(businessId, year) { return db.prepare(`SELECT COUNT(*) AS invoice_count, MAX(CAST(SUBSTR(invoice_number, 6) AS INTEGER)) AS last_invoice_no FROM invoices WHERE business_id = ? AND invoice_number LIKE ?`).get(businessId, `${year}-%`); },
};
