import { ApiError } from "../shared/errors.js";
import { audit } from "../shared/audit.js";
import { createDocument, getDocument, updateDocument } from "../shared/database.js";
import { requireSession, listSessions, revokeSessionById } from "../shared/sessions.js";
import { requireSuperAdmin } from "../shared/rbac.js";
import { decryptSecret, encryptSecret, generateTotpSecret, hashPassword, secureToken, verifyTotp } from "../shared/security.js";
import { enforceRateLimit } from "../shared/rateLimit.js";
import { loadConfig } from "../shared/config.js";
import type { HttpRequest, HttpResponse } from "../shared/http.js";
import { json } from "../shared/http.js";

/**
 * NEXORA is DigiSeva's name for standard TOTP two-factor auth, compatible
 * with any authenticator app (Google Authenticator, Authy, Microsoft
 * Authenticator, 1Password, etc.) via the standard otpauth:// URI / QR code.
 * There is no external callback service: the TOTP secret is generated and
 * verified entirely server-side (see docs/NEXORA_INTEGRATION.md).
 */

const COLLECTION = "nexora_enrollments";
const ISSUER = "DigiSeva Admin";

interface Enrollment {
  enrollmentId: string;
  targetAdmin: string;
  secretEncrypted: string;
  state: "PENDING" | "ACTIVE" | "EXPIRED" | "CANCELLED";
  createdAt: string;
  expiresAt: string;
  usedAt?: string;
}
interface AdminRecord { $id: string; email: string; role: string; enabled: boolean; nexoraState: string; nexoraSecretEncrypted?: string; }

function requestId(request: HttpRequest): string { return request.headers.get("x-request-id") || "unknown"; }
function cookieName(): string { return loadConfig().sessionCookieName; }

function otpauthUri(secret: string, accountLabel: string): string {
  const label = encodeURIComponent(`${ISSUER}:${accountLabel}`);
  const issuer = encodeURIComponent(ISSUER);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${issuer}&algorithm=SHA1&digits=6&period=30`;
}

function assertNotExpired(record: Enrollment): void {
  if (record.state === "PENDING" && Date.now() >= Date.parse(record.expiresAt)) {
    throw new ApiError("AUTHENTICATION_REQUIRED", "Enrollment expired. Generate a new QR code.", 410);
  }
}

/** Super Admin starts (or re-starts) enrollment for themself or another admin. */
export async function createEnrollment(request: HttpRequest): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]);
  if (session.role !== "SUPER_ADMIN") throw new ApiError("FORBIDDEN", "Only a Super Admin can enroll an authenticator.", 403);
  const targetAdmin = (request.body as { adminId?: string }).adminId || session.adminId;
  const admin = await getDocument<AdminRecord>("admins", targetAdmin);
  if (!admin.enabled) throw new ApiError("FORBIDDEN", "The target admin is disabled.", 403);

  const enrollmentId = secureToken(18);
  const secret = generateTotpSecret();
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
  await createDocument<Enrollment>(COLLECTION, {
    enrollmentId,
    targetAdmin,
    secretEncrypted: encryptSecret(secret),
    state: "PENDING",
    createdAt: new Date().toISOString(),
    expiresAt,
  }, enrollmentId);

  await audit("nexora.enrollment.created", "SUCCESS", requestId(request), session, "nexora_enrollment", enrollmentId, { targetAdmin });

  // The raw secret is returned exactly once, over this authenticated response,
  // so the frontend can render it as a QR code (otpauth:// URI) and as a
  // manual-entry fallback. It is never logged and never returned again.
  return json(201, {
    enrollmentId,
    expiresAt,
    otpauthUri: otpauthUri(secret, admin.email),
    manualEntryKey: secret,
  });
}

export async function getEnrollment(request: HttpRequest, enrollmentId: string): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]);
  const record = await getDocument<Enrollment>(COLLECTION, enrollmentId);
  if (record.targetAdmin !== session.adminId && session.role !== "SUPER_ADMIN") throw new ApiError("FORBIDDEN", "You do not have access to this enrollment.", 403);
  if (record.state === "PENDING" && Date.now() >= Date.parse(record.expiresAt)) {
    await updateDocument<Enrollment>(COLLECTION, enrollmentId, { state: "EXPIRED" });
    record.state = "EXPIRED";
  }
  return json(200, { enrollmentId: record.enrollmentId, state: record.state, expiresAt: record.expiresAt });
}

/** Admin scans the QR with any TOTP app, then submits the current 6-digit code here to activate it. */
export async function verifyEnrollment(request: HttpRequest, enrollmentId: string): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]);
  const record = await getDocument<Enrollment>(COLLECTION, enrollmentId);
  if (record.targetAdmin !== session.adminId && session.role !== "SUPER_ADMIN") throw new ApiError("FORBIDDEN", "You do not have access to this enrollment.", 403);
  assertNotExpired(record);
  if (record.state !== "PENDING") throw new ApiError("VALIDATION_ERROR", "Enrollment is not ready for verification.");

  enforceRateLimit(`nexora-enroll-verify:${enrollmentId}`, 5, 10 * 60 * 1000);
  const token = (request.body as { token?: string }).token?.trim();
  if (!token || !/^\d{6}$/.test(token)) throw new ApiError("VALIDATION_ERROR", "A six-digit authenticator code is required.");

  const valid = await verifyTotp(decryptSecret(record.secretEncrypted), token);
  if (!valid) {
    await audit("nexora.enrollment.verify_failed", "FAILURE", requestId(request), session, "nexora_enrollment", enrollmentId);
    throw new ApiError("AUTHENTICATION_REQUIRED", "Invalid authenticator code. Check the time on your device and try again.", 401);
  }

  await updateDocument<Enrollment>(COLLECTION, enrollmentId, { state: "ACTIVE", usedAt: new Date().toISOString() });
  await updateDocument<AdminRecord>("admins", record.targetAdmin, { nexoraState: "ACTIVE", nexoraSecretEncrypted: record.secretEncrypted });

  const recoveryCodes = Array.from({ length: 8 }, () => `${secureToken(6)}-${secureToken(6)}`.toUpperCase());
  await Promise.all(recoveryCodes.map(async (code) => createDocument("admin_recovery_codes", {
    adminId: record.targetAdmin,
    codeHash: await hashPassword(code, process.env.PASSWORD_PEPPER || ""),
    createdAt: new Date().toISOString(),
  })));

  await audit("nexora.enrollment.activated", "SUCCESS", requestId(request), session, "admin", record.targetAdmin);
  return json(200, { state: "ACTIVE", recoveryCodes });
}

export async function cancelEnrollment(request: HttpRequest, enrollmentId: string): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]);
  if (session.role !== "SUPER_ADMIN") throw new ApiError("FORBIDDEN", "Only a Super Admin can cancel enrollment.", 403);
  const record = await getDocument<Enrollment>(COLLECTION, enrollmentId);
  if (["ACTIVE", "CANCELLED"].includes(record.state)) throw new ApiError("VALIDATION_ERROR", "Enrollment cannot be cancelled.");
  await updateDocument<Enrollment>(COLLECTION, enrollmentId, { state: "CANCELLED", usedAt: new Date().toISOString() });
  await audit("nexora.enrollment.cancelled", "SUCCESS", requestId(request), session, "nexora_enrollment", enrollmentId);
  return json(200, { state: "CANCELLED" });
}

export async function revokeNexora(request: HttpRequest): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]); requireSuperAdmin(session);
  const targetAdmin = (request.body as { adminId?: string }).adminId || session.adminId;
  await updateDocument<AdminRecord>("admins", targetAdmin, { nexoraState: "NOT_ENROLLED", nexoraSecretEncrypted: "" });
  const sessions = await listSessions(targetAdmin);
  await Promise.all(sessions.filter((item) => !item.revokedAt).map((item) => revokeSessionById(targetAdmin, item.sessionId)));
  await audit("nexora.revoked", "SUCCESS", requestId(request), session, "admin", targetAdmin);
  return json(200, { state: "NOT_ENROLLED", sessionsRevoked: sessions.length });
}

export async function reEnrollNexora(request: HttpRequest): Promise<HttpResponse> {
  const session = await requireSession(request.cookies[cookieName()]); requireSuperAdmin(session);
  const targetAdmin = (request.body as { adminId?: string }).adminId || session.adminId;
  await updateDocument<AdminRecord>("admins", targetAdmin, { nexoraState: "NOT_ENROLLED", nexoraSecretEncrypted: "" });
  await audit("nexora.re_enroll.started", "SUCCESS", requestId(request), session, "admin", targetAdmin);
  return createEnrollment({ ...request, body: { adminId: targetAdmin } });
}
