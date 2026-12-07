// Single source of truth for the Appwrite database schema, shared by
// provision-appwrite.mjs (create what's missing) and fix-appwrite-schema.mjs
// (detect/correct attributes that already exist with the wrong type).

import { IndexType } from "node-appwrite";

// ---- Attribute helpers -----------------------------------------------------

const str = (key, size = 255, opts = {}) => ({ kind: "string", key, size, ...opts });
const bigstr = (key, opts = {}) => ({ kind: "string", key, size: 20000, ...opts });
const int = (key, opts = {}) => ({ kind: "integer", key, ...opts });
const bool = (key, opts = {}) => ({ kind: "boolean", key, ...opts });
const dt = (key, opts = {}) => ({ kind: "datetime", key, ...opts });
const arr = (key, size = 255) => ({ kind: "string", key, size, array: true });

function idx(key, type, attributes) {
  return { key, type, attributes };
}

// ---- Collection definitions (from docs/APPWRITE_SCHEMA.md) ----------------

const COLLECTIONS = [
  {
    id: "customers",
    name: "Customers",
    attributes: [str("name"), str("mobileHash"), str("emailHash"), dt("createdAt"), dt("lastActivityAt")],
    indexes: [idx("uniq_mobileHash", IndexType.Unique, ["mobileHash"]), idx("uniq_emailHash", IndexType.Unique, ["emailHash"])],
  },
  {
    id: "applications",
    name: "Applications",
    attributes: [
      str("applicationId"), str("serviceId"), int("serviceVersion"), str("customerRef"),
      str("status"), str("paymentStatus"), str("jurisdiction"),
      dt("createdAt"), dt("updatedAt"), dt("completedAt", { required: false }),
    ],
    indexes: [
      idx("uniq_applicationId", IndexType.Unique, ["applicationId"]),
      idx("idx_customerRef", IndexType.Key, ["customerRef"]),
      idx("idx_status", IndexType.Key, ["status"]),
      idx("idx_createdAt", IndexType.Key, ["createdAt"]),
    ],
  },
  {
    id: "application_events",
    name: "Application Events",
    attributes: [str("applicationRef"), str("type"), str("actorRef"), bigstr("payload"), dt("createdAt")],
    indexes: [idx("idx_applicationRef", IndexType.Key, ["applicationRef"]), idx("idx_createdAt", IndexType.Key, ["createdAt"])],
  },
  {
    id: "application_documents",
    name: "Application Documents",
    attributes: [
      str("applicationRef"), str("customerRef"), str("type"), str("storageId"),
      str("originalFilename"), str("mimeType"), int("size"), str("checksum"),
      str("status"), dt("uploadedAt"), dt("verifiedAt", { required: false }), str("verifiedBy", 255, { required: false }),
    ],
    indexes: [idx("idx_applicationRef", IndexType.Key, ["applicationRef"]), idx("idx_customerRef", IndexType.Key, ["customerRef"]), idx("idx_status", IndexType.Key, ["status"])],
  },
  {
    id: "payments",
    name: "Payments",
    attributes: [
      str("paymentId"), str("applicationRef"), int("amountPaise"), int("governmentFeePaise"),
      int("digiSevaFeePaise"), int("otherChargesPaise"), int("totalPaise"), str("status"),
      str("providerReference", 255, { required: false }), dt("initiatedAt"),
      dt("paidAt", { required: false }), dt("verifiedAt", { required: false }), str("idempotencyKey"),
    ],
    indexes: [
      idx("uniq_paymentId", IndexType.Unique, ["paymentId"]),
      idx("uniq_idempotencyKey", IndexType.Unique, ["idempotencyKey"]),
      idx("idx_applicationRef", IndexType.Key, ["applicationRef"]),
      idx("idx_status", IndexType.Key, ["status"]),
    ],
  },
  {
    id: "payment_events",
    name: "Payment Events",
    attributes: [str("paymentRef"), str("providerEventId"), str("eventType"), bool("signatureVerified"), str("payloadHash"), dt("createdAt")],
    indexes: [idx("uniq_providerEventId", IndexType.Unique, ["providerEventId"]), idx("idx_paymentRef", IndexType.Key, ["paymentRef"])],
  },
  {
    id: "receipts",
    name: "Receipts",
    attributes: [str("receiptId"), str("applicationRef"), str("paymentRef"), str("storageId"), dt("createdAt")],
    indexes: [idx("uniq_receiptId", IndexType.Unique, ["receiptId"]), idx("uniq_applicationRef", IndexType.Unique, ["applicationRef"])],
  },
  {
    id: "messages",
    name: "Messages",
    attributes: [str("applicationRef"), str("customerRef"), str("senderType"), bigstr("body"), dt("createdAt"), dt("readAt", { required: false })],
    indexes: [idx("idx_applicationRef", IndexType.Key, ["applicationRef"]), idx("idx_customerRef", IndexType.Key, ["customerRef"]), idx("idx_createdAt", IndexType.Key, ["createdAt"])],
  },
  {
    id: "support_tickets",
    name: "Support Tickets",
    attributes: [
      str("ticketId"), str("applicationRef"), str("customerRef"), str("category"), str("priority"),
      str("status"), str("assignedAdmin", 255, { required: false }), dt("createdAt"), dt("updatedAt"), dt("resolvedAt", { required: false }),
    ],
    indexes: [idx("uniq_ticketId", IndexType.Unique, ["ticketId"]), idx("idx_status", IndexType.Key, ["status"]), idx("idx_assignedAdmin", IndexType.Key, ["assignedAdmin"])],
  },
  {
    id: "sla_records",
    name: "SLA Records",
    attributes: [str("applicationRef"), dt("targetAt"), dt("warningAt"), dt("overdueAt"), str("state"), dt("updatedAt")],
    indexes: [idx("idx_state", IndexType.Key, ["state"]), idx("idx_overdueAt", IndexType.Key, ["overdueAt"])],
  },
  {
    id: "services",
    name: "Services",
    attributes: [
      str("serviceId"), str("name"), str("category"), str("authority"), str("jurisdiction"),
      bigstr("eligibility"), arr("documents"), int("governmentFeePaise"), int("digiSevaFeePaise"),
      int("otherChargesPaise"), str("estimatedTime"), arr("steps"), str("officialPortal", 2048),
      bool("active"), int("version"), dt("lastVerified"),
    ],
    indexes: [idx("uniq_serviceId", IndexType.Unique, ["serviceId"]), idx("idx_active", IndexType.Key, ["active"]), idx("idx_category", IndexType.Key, ["category"])],
  },
  {
    id: "service_versions",
    name: "Service Versions",
    attributes: [str("serviceRef"), int("version"), bigstr("snapshot"), str("createdBy"), dt("createdAt")],
    indexes: [idx("uniq_service_version", IndexType.Unique, ["serviceRef", "version"])],
  },
  {
    id: "service_fees",
    name: "Service Fees",
    attributes: [str("serviceRef"), str("jurisdiction"), int("governmentFeePaise"), int("digiSevaFeePaise"), int("otherChargesPaise"), dt("effectiveFrom"), dt("effectiveTo", { required: false })],
    indexes: [idx("idx_serviceRef", IndexType.Key, ["serviceRef"]), idx("idx_jurisdiction", IndexType.Key, ["jurisdiction"])],
  },
  {
    id: "official_sources",
    name: "Official Sources",
    attributes: [str("serviceRef"), str("authority"), str("state"), str("department"), str("url", 2048), str("sourceType"), dt("verifiedAt", { required: false }), str("verifiedBy", 255, { required: false }), str("status")],
    indexes: [idx("idx_serviceRef", IndexType.Key, ["serviceRef"]), idx("idx_status", IndexType.Key, ["status"]), idx("idx_verifiedAt", IndexType.Key, ["verifiedAt"])],
  },
  {
    id: "admins",
    name: "Admins",
    attributes: [str("email"), str("passwordHash", 512), str("role"), bool("enabled"), str("nexoraState", 255, { required: false }), dt("createdAt"), dt("lastLoginAt", { required: false })],
    indexes: [idx("uniq_email", IndexType.Unique, ["email"]), idx("idx_enabled", IndexType.Key, ["enabled"])],
  },
  {
    id: "admin_roles",
    name: "Admin Roles",
    attributes: [str("name"), str("description", 1024, { required: false }), bool("enabled")],
    indexes: [idx("uniq_name", IndexType.Unique, ["name"])],
  },
  {
    id: "admin_permissions",
    name: "Admin Permissions",
    attributes: [str("roleRef"), str("permission"), bool("enabled"), str("updatedBy", 255, { required: false }), dt("updatedAt")],
    indexes: [idx("uniq_role_permission", IndexType.Unique, ["roleRef", "permission"])],
  },
  {
    id: "audit_logs",
    name: "Audit Logs",
    attributes: [str("actorRef"), str("actorRole"), str("action"), str("resourceType"), str("resourceId"), dt("timestamp"), str("result"), bigstr("metadata", { required: false }), str("requestId")],
    indexes: [
      idx("idx_timestamp", IndexType.Key, ["timestamp"]),
      idx("idx_actorRef", IndexType.Key, ["actorRef"]),
      idx("idx_resource", IndexType.Key, ["resourceType", "resourceId"]),
      idx("idx_requestId", IndexType.Key, ["requestId"]),
    ],
  },
  {
    id: "notification_logs",
    name: "Notification Logs",
    attributes: [str("channel"), str("template"), str("recipientHash"), str("applicationRef", 255, { required: false }), str("status"), str("providerId", 255, { required: false }), dt("createdAt")],
    indexes: [idx("idx_applicationRef", IndexType.Key, ["applicationRef"]), idx("idx_status", IndexType.Key, ["status"]), idx("idx_createdAt", IndexType.Key, ["createdAt"])],
  },
  {
    id: "system_health",
    name: "System Health",
    attributes: [str("component"), str("status"), dt("checkedAt"), int("latencyMs", { required: false }), bigstr("details", { required: false })],
    indexes: [idx("uniq_component_checkedAt", IndexType.Unique, ["component", "checkedAt"])],
  },
  // --- Not in APPWRITE_SCHEMA.md, but required by backend/src/functions/nexora.ts (standard TOTP enrollment) ---
  {
    id: "nexora_enrollments",
    name: "Nexora Enrollments",
    attributes: [str("enrollmentId"), str("targetAdmin"), str("secretEncrypted", 512), str("state"), dt("createdAt"), dt("expiresAt"), dt("usedAt", { required: false })],
    indexes: [idx("uniq_enrollmentId", IndexType.Unique, ["enrollmentId"]), idx("idx_targetAdmin", IndexType.Key, ["targetAdmin"])],
  },
  // --- Not in APPWRITE_SCHEMA.md, but required by backend/src/functions/admin.ts (recovery codes) ---
  {
    id: "admin_recovery_codes",
    name: "Admin Recovery Codes",
    attributes: [str("adminId"), str("codeHash", 512), dt("createdAt"), dt("usedAt", { required: false })],
    indexes: [idx("idx_adminId", IndexType.Key, ["adminId"])],
  },
  // --- Not in APPWRITE_SCHEMA.md, but required by backend/src/shared/sessions.ts ---
  {
    id: "admin_sessions",
    name: "Admin Sessions",
    attributes: [str("sessionId"), str("adminId"), str("role"), dt("createdAt"), dt("expiresAt"), dt("revokedAt", { required: false })],
    indexes: [idx("uniq_sessionId", IndexType.Unique, ["sessionId"]), idx("idx_adminId", IndexType.Key, ["adminId"])],
  },
  {
    id: "admin_auth_challenges",
    name: "Admin Auth Challenges",
    attributes: [
      str("challengeId"), str("adminId"), str("role"), dt("createdAt"), dt("expiresAt"),
      int("attempts"), dt("usedAt", { required: false }), int("lastAcceptedStep", { required: false }),
    ],
    indexes: [idx("uniq_challengeId", IndexType.Unique, ["challengeId"])],
  },
];

export { COLLECTIONS };
