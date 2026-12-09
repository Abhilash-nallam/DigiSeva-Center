import { ApiError } from "../shared/errors.js";
import { audit } from "../shared/audit.js";
import { createDocument, listDocuments, updateDocument, Query } from "../shared/database.js";
import { enforceRateLimit } from "../shared/rateLimit.js";
import { createAuthChallenge, createSession, requireAuthChallenge, requireSession, revokeSession, updateAuthChallenge } from "../shared/sessions.js";
import { decryptSecret, encryptSecret, generateTotpSecret, hashPassword, secureToken, verifyPassword, verifyTotp } from "../shared/security.js";
import type { AdminRole } from "../shared/models.js";
import type { HttpRequest, HttpResponse } from "../shared/http.js";
import { expiredCookie, json, sessionCookie } from "../shared/http.js";

interface AdminRecord { $id: string; email: string; passwordHash: string; role: AdminRole; enabled: boolean; nexoraState: string; nexoraSecretEncrypted?: string; }
interface EnrollmentData { enrollmentId: string; targetAdmin: string; secretEncrypted: string; state: string; createdAt: string; expiresAt: string; usedAt?: string; }
interface Enrollment extends EnrollmentData { $id: string; }

const ENROLLMENTS_COLLECTION = "nexora_enrollments";
const ISSUER = "DigiSeva Admin";

function requestId(request: HttpRequest): string { return request.headers.get("x-request-id") || "unknown"; }
function cookieName(): string { return process.env.SESSION_COOKIE_NAME || "ds_admin_session"; }

function otpauthUri(secret: string, accountLabel: string): string {
  const label = encodeURIComponent(`${ISSUER}:${accountLabel}`);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent(ISSUER)}&algorithm=SHA1&digits=6&period=30`;
}

async function generateRecoveryCodes(adminId: string, pepper: string): Promise<string[]> {
  const codes = Array.from({ length: 8 }, () => `${secureToken(6)}-${secureToken(6)}`.toUpperCase());
  await Promise.all(codes.map(async (code) => createDocument("admin_recovery_codes", {
    adminId,
    codeHash: await hashPassword(code, pepper),
    createdAt: new Date().toISOString(),
  })));
  return codes;
}

export async function login(request: HttpRequest): Promise<HttpResponse> {
  enforceRateLimit(`admin-login:${request.headers.get("x-forwarded-for") || "unknown"}`, 5, 15 * 60 * 1000);
  const body = request.body as { email?: string; password?: string };
  const email = body.email?.trim().toLowerCase();
  if (!email || !body.password) throw new ApiError("VALIDATION_ERROR", "Email and password are required.");
  const admins = await listDocuments<AdminRecord>("admins", [], 100);
  const admin = admins.items.find((item) => item.email.toLowerCase() === email);
  const valid = Boolean(admin && admin.enabled && await verifyPassword(body.password, process.env.PASSWORD_PEPPER || "", admin.passwordHash));
  if (!valid || !admin) { await audit("admin.login", "FAILURE", requestId(request), undefined, "admin", email); throw new ApiError("AUTHENTICATION_REQUIRED", "Invalid credentials.", 401); }

  if (admin.nexoraState !== "ACTIVE" || !admin.nexoraSecretEncrypted) {
    // Bootstrap exception: if NOBODY in the whole system has an active
    // authenticator yet, nobody could ever call the normal (session-gated)
    // enrollment endpoint to fix that. Allow this one Super Admin to enroll
    // their own authenticator, right now, inside this authenticated
    // response -- the raw secret is never logged or stored anywhere else.
    const noOneCanLogIn = !admins.items.some((item) => item.nexoraState === "ACTIVE");
    if (admin.nexoraState === "NOT_ENROLLED" && admin.role === "SUPER_ADMIN" && noOneCanLogIn) {
      const secret = generateTotpSecret();
      const enrollmentId = secureToken(18);
      const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
      await createDocument<EnrollmentData>(ENROLLMENTS_COLLECTION, {
        enrollmentId,
        targetAdmin: admin.$id,
        secretEncrypted: encryptSecret(secret),
        state: "PENDING",
        createdAt: new Date().toISOString(),
        expiresAt,
      }, enrollmentId);
      const result = await createAuthChallenge(admin.$id, admin.role);
      await audit("admin.bootstrap_enrollment.started", "SUCCESS", requestId(request), undefined, "admin", admin.$id);
      return json(200, {
        bootstrapEnrollment: true,
        otpauthUri: otpauthUri(secret, admin.email),
        manualEntryKey: secret,
        expiresAt,
      }, { "Set-Cookie": sessionCookie("ds_admin_challenge", result.cookie, 600) });
    }
    throw new ApiError("CONFIGURATION_REQUIRED", "NEXORA authentication is not active for this account.", 503);
  }

  const result = await createAuthChallenge(admin.$id, admin.role);
  await audit("admin.login", "SUCCESS", requestId(request), undefined, "admin", admin.$id);
  return json(200, { challengeRequired: true, expiresAt: result.challenge.expiresAt }, { "Set-Cookie": sessionCookie("ds_admin_challenge", result.cookie, 300) });
}

export async function verifyTotpLogin(request: HttpRequest): Promise<HttpResponse> {
  const challenge = await requireAuthChallenge(request.cookies.ds_admin_challenge);
  enforceRateLimit(`admin-totp:${challenge.adminId}`, 5, 5 * 60 * 1000);
  const token = (request.body as { token?: string }).token?.trim();
  if (!token || !/^\d{6}$/.test(token)) throw new ApiError("VALIDATION_ERROR", "A six-digit authenticator code is required.");
  const admins = await listDocuments<AdminRecord>("admins", [], 100);
  const admin = admins.items.find((item) => item.$id === challenge.adminId);
  if (!admin || !admin.enabled) throw new ApiError("AUTHENTICATION_REQUIRED", "Authentication is unavailable.", 401);
  await updateAuthChallenge(challenge.challengeId, { attempts: challenge.attempts + 1 });

  if (admin.nexoraState !== "ACTIVE") {
    // Completing the bootstrap self-enrollment started in login() above.
    const pending = await listDocuments<Enrollment>(ENROLLMENTS_COLLECTION, [
      Query.equal("targetAdmin", admin.$id),
      Query.equal("state", "PENDING"),
    ], 5);
    const record = pending.items[0];
    if (!record) throw new ApiError("AUTHENTICATION_REQUIRED", "No pending enrollment. Log in again to restart.", 401);
    if (Date.now() >= Date.parse(record.expiresAt)) throw new ApiError("AUTHENTICATION_REQUIRED", "Enrollment expired. Log in again to restart.", 410);
    const valid = await verifyTotp(decryptSecret(record.secretEncrypted), token);
    if (!valid) { await audit("admin.bootstrap_enrollment.verify_failed", "FAILURE", requestId(request), undefined, "admin", admin.$id); throw new ApiError("AUTHENTICATION_REQUIRED", "Invalid authenticator code.", 401); }
    await updateDocument<Enrollment>(ENROLLMENTS_COLLECTION, record.$id, { state: "ACTIVE", usedAt: new Date().toISOString() });
    await updateDocument<AdminRecord>("admins", admin.$id, { nexoraState: "ACTIVE", nexoraSecretEncrypted: record.secretEncrypted });
    const recoveryCodes = await generateRecoveryCodes(admin.$id, process.env.PASSWORD_PEPPER || "");
    await updateAuthChallenge(challenge.challengeId, { usedAt: new Date().toISOString() });
    const result = await createSession(admin.$id, admin.role);
    await audit("admin.bootstrap_enrollment.activated", "SUCCESS", requestId(request), undefined, "admin", admin.$id);
    await audit("session.created", "SUCCESS", requestId(request), result.session, "session", result.session.sessionId);
    return json(200, { authenticated: true, adminId: admin.$id, role: admin.role, recoveryCodes }, { "Set-Cookie": sessionCookie(cookieName(), result.cookie) });
  }

  if (!admin.nexoraSecretEncrypted) throw new ApiError("AUTHENTICATION_REQUIRED", "Authentication is unavailable.", 401);
  const valid = await verifyTotp(decryptSecret(admin.nexoraSecretEncrypted), token);
  if (!valid) { await audit("admin.totp", "FAILURE", requestId(request), undefined, "admin", admin.$id); throw new ApiError("AUTHENTICATION_REQUIRED", "Invalid authenticator code.", 401); }
  await updateAuthChallenge(challenge.challengeId, { usedAt: new Date().toISOString() });
  const result = await createSession(admin.$id, admin.role);
  await audit("admin.totp", "SUCCESS", requestId(request), { ...result.session }, "admin", admin.$id);
  await audit("session.created", "SUCCESS", requestId(request), result.session, "session", result.session.sessionId);
  return json(200, { authenticated: true, adminId: admin.$id, role: admin.role }, { "Set-Cookie": sessionCookie(cookieName(), result.cookie) });
}

export async function session(request: HttpRequest): Promise<HttpResponse> { const value = await requireSession(request.cookies[cookieName()]); return json(200, value); }
export async function logout(request: HttpRequest): Promise<HttpResponse> { await revokeSession(request.cookies[cookieName()]); return json(204, null, { "Set-Cookie": expiredCookie(cookieName()) }); }
