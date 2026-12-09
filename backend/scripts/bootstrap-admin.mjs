#!/usr/bin/env node
/**
 * Creates (or updates) the first Super Admin account.
 *
 * This script NEVER prints or stores a TOTP secret or the plaintext
 * password anywhere -- only a bcrypt hash goes into the database. That's
 * deliberate: this repo is public, and GitHub Actions logs for a public
 * repo are publicly viewable, so nothing secret should ever appear in a
 * log line here.
 *
 * The admin record is created with nexoraState "NOT_ENROLLED". The actual
 * authenticator (TOTP) setup happens the first time this admin logs in,
 * entirely inside their own authenticated browser session -- see the
 * bootstrap branch in backend/src/functions/auth.ts. That response is
 * never logged anywhere; it only ever reaches the admin's own browser.
 *
 * Required env vars:
 *   APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY, APPWRITE_DATABASE_ID
 *   PASSWORD_PEPPER            (must match the value set on the Function)
 *   ADMIN_BOOTSTRAP_EMAIL      (should come from a GitHub secret, not a workflow input)
 *   ADMIN_BOOTSTRAP_PASSWORD   (should come from a GitHub secret, not a workflow input --
 *                               GitHub masks secret values in logs; it does not mask
 *                               workflow_dispatch input values)
 */
import { Client, Databases, Query, ID } from "node-appwrite";
import bcrypt from "bcryptjs";
import { env } from "./appwrite-helpers.mjs";

const ENDPOINT = env("APPWRITE_ENDPOINT");
const PROJECT_ID = env("APPWRITE_PROJECT_ID");
const API_KEY = env("APPWRITE_API_KEY");
const DATABASE_ID = env("APPWRITE_DATABASE_ID");
const PEPPER = env("PASSWORD_PEPPER");
const RAW_EMAIL = env("ADMIN_BOOTSTRAP_EMAIL");
const PASSWORD = env("ADMIN_BOOTSTRAP_PASSWORD");

const EMAIL = RAW_EMAIL.trim().toLowerCase();

if (PASSWORD.length < 12) {
  console.error("ADMIN_BOOTSTRAP_PASSWORD must be at least 12 characters. Refusing to proceed.");
  process.exit(1);
}
if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(EMAIL)) {
  console.error("ADMIN_BOOTSTRAP_EMAIL doesn't look like a valid email address. Refusing to proceed.");
  process.exit(1);
}

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const databases = new Databases(client);

async function main() {
  // Matches backend/src/shared/security.ts hashPassword() exactly: bcrypt(password + pepper, 12).
  const passwordHash = await bcrypt.hash(`${PASSWORD}${PEPPER}`, 12);

  const existing = await databases.listDocuments(DATABASE_ID, "admins", [Query.equal("email", EMAIL)]);

  if (existing.total > 0) {
    const doc = existing.documents[0];
    await databases.updateDocument(DATABASE_ID, "admins", doc.$id, {
      passwordHash,
      role: "SUPER_ADMIN",
      enabled: true,
      // Deliberately NOT touching nexoraState/nexoraSecretEncrypted here:
      // if this admin already completed authenticator setup, re-running
      // this script (e.g. to reset a forgotten password) must not force
      // them through enrollment again.
    });
    console.log(`Updated existing admin account (id ${doc.$id}). Password changed; authenticator enrollment state left as-is.`);
  } else {
    const doc = await databases.createDocument(DATABASE_ID, "admins", ID.unique(), {
      email: EMAIL,
      passwordHash,
      role: "SUPER_ADMIN",
      enabled: true,
      nexoraState: "NOT_ENROLLED",
      createdAt: new Date().toISOString(),
    });
    console.log(`Created Super Admin account (id ${doc.$id}).`);
  }

  console.log("");
  console.log("Nothing secret was printed to this log.");
  console.log("Next: open the admin login page and sign in with this email and password.");
  console.log("Because no admin anywhere has an active authenticator yet, the login screen");
  console.log("will show a QR code for you to scan with any authenticator app (Google");
  console.log("Authenticator, Authy, etc.) -- that setup happens entirely in your own browser,");
  console.log("is never logged, and only works for this one bootstrap case.");
}

main().catch((error) => {
  console.error("\nBootstrap failed:", error);
  process.exit(1);
});
