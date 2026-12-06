# DigiSeva NEXORA Two-Factor Authentication

NEXORA is DigiSeva's name for its mandatory admin two-factor authentication.
It is standard TOTP (RFC 6238), compatible with **any** authenticator app —
Google Authenticator, Authy, Microsoft Authenticator, 1Password, Bitwarden,
etc. There is no external NEXORA service or vendor; "NEXORA" is simply the
name of this feature inside DigiSeva. The server generates and verifies the
TOTP secret itself; nothing is ever sent to a third party.

## Enrollment flow

1. An authenticated Super Admin calls `POST /api/admin/nexora/enrollments`
   (for themself, or for another admin via `{ adminId }`).
2. The server generates a random TOTP secret, encrypts it at rest (AES-256-GCM,
   key from `NEXORA_SECRET_ENCRYPTION_KEY`), and stores a `nexora_enrollments`
   record with state `PENDING` and a 10-minute expiry.
3. The server returns, **once**, over this authenticated response:
   - `otpauthUri`: a standard `otpauth://totp/...` URI, rendered client-side
     as a QR code with the `qrcode` package.
   - `manualEntryKey`: the same secret in base32, for manual entry if the
     admin can't scan a QR code.
   The raw secret is never logged, never stored in the frontend, and never
   returned again after this call.
4. The admin scans the QR (or enters the key manually) in any TOTP-capable
   authenticator app.
5. The admin submits the current 6-digit code to
   `POST /api/admin/nexora/enrollments/:id/verify`. The server checks it
   against the stored secret (rate-limited, replay-naturally-bounded by the
   30-second TOTP window). On success:
   - The enrollment moves to `ACTIVE`.
   - The admin's record gets `nexoraState: "ACTIVE"` and the encrypted
     secret.
   - 8 one-time recovery codes are generated, hashed, and returned once.

## States

`PENDING -> ACTIVE` (happy path), or `PENDING -> EXPIRED` (10 minutes pass
unused), or `PENDING -> CANCELLED` (Super Admin cancels). There is no
`SCANNED`/`CONFIRMED` intermediate state — unlike a push-based authenticator,
a standard TOTP app has no way to report back to the server that it scanned
a code, so the only server-observable event is the admin submitting a valid
6-digit code.

## Login contract

- `POST /api/admin/auth/login`: email and password; returns an expiring
  server-side challenge cookie only. Fails with `CONFIGURATION_REQUIRED` if
  the admin's NEXORA state isn't `ACTIVE` yet (i.e. they haven't completed
  enrollment).
- `POST /api/admin/auth/verify-totp`: challenge cookie plus the current
  6-digit code; returns a secure session cookie on success.
- TOTP attempts are rate-limited and audited.
- Session cookies are `HttpOnly`, `Secure`, and `SameSite=Lax` or stricter.

## Recovery and rotation

Recovery codes are one-time use, stored only as bcrypt hashes, and every use
is audited. Re-enrollment and secret rotation require Super Admin
authorization. Raw TOTP secrets are never returned after the enrollment
response that created them.

## Required server configuration

- `NEXORA_SECRET_ENCRYPTION_KEY`: 32 random bytes, base64-encoded, used to
  encrypt TOTP secrets at rest. Generate with:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
- `PASSWORD_PEPPER`: used for both admin password hashing and recovery-code
  hashing.

Health checks report NEXORA as `CONFIGURATION_REQUIRED` until both of the
above are set.
