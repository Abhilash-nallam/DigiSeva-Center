#!/usr/bin/env node
/**
 * Seeds admin_roles and admin_permissions with the defaults from
 * docs/RBAC_PERMISSION_MATRIX.md. SUPER_ADMIN permissions are hardcoded in
 * backend/src/shared/rbac.ts (not stored), so this only writes the
 * OPERATIONS_ADMIN row and its default-enabled permissions.
 *
 * Run after scripts/provision-appwrite.mjs, with the same env vars.
 */
import { Client, Databases, Query, ID } from "node-appwrite";

function env(name) {
  const value = process.env[name]?.trim();
  if (!value) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

const ENDPOINT = env("APPWRITE_ENDPOINT");
const PROJECT_ID = env("APPWRITE_PROJECT_ID");
const API_KEY = env("APPWRITE_API_KEY");
const DATABASE_ID = env("APPWRITE_DATABASE_ID");

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const databases = new Databases(client);

// true = ON by default for Operations Admin, matching the matrix's "yes" rows.
// Everything marked "configurable" or "no by default" starts false; a
// Super Admin can flip it on later via patchRolePermissions.
const OPERATIONS_ADMIN_DEFAULTS = {
  "applications.read": true,
  "applications.edit": false,
  "applications.status": false,
  "customers.read": true,
  "customers.reveal": false,
  "documents.read": false,
  "documents.verify": false,
  "documents.reject": false,
  "payments.read": true,
  "payments.verify": false,
  "payments.reject": false,
  "support.manage": false,
  "sla.manage": false,
  "services.manage": false,
  "fees.manage": false,
  "sources.manage": false,
  "admins.manage": false,
  "roles.manage": false,
  "nexora.manage": false,
  "security.manage": false,
  "settings.manage": false,
  "audit.read": false,
  "health.read": false,
};

async function ensureRole(name, description) {
  const existing = await databases.listDocuments(DATABASE_ID, "admin_roles", [Query.equal("name", name)]);
  if (existing.total > 0) {
    console.log(`Role exists: ${name}`);
    return existing.documents[0];
  }
  const doc = await databases.createDocument(DATABASE_ID, "admin_roles", ID.unique(), { name, description, enabled: true });
  console.log(`Created role: ${name}`);
  return doc;
}

async function ensurePermission(roleRef, permission, enabled) {
  const existing = await databases.listDocuments(DATABASE_ID, "admin_permissions", [
    Query.equal("roleRef", roleRef),
    Query.equal("permission", permission),
  ]);
  if (existing.total > 0) {
    console.log(`  permission exists: ${permission} (leaving as-is)`);
    return;
  }
  await databases.createDocument(DATABASE_ID, "admin_permissions", ID.unique(), {
    roleRef,
    permission,
    enabled,
    updatedBy: "seed-script",
    updatedAt: new Date().toISOString(),
  });
  console.log(`  created permission: ${permission} = ${enabled}`);
}

async function main() {
  console.log(`Seeding RBAC defaults into ${DATABASE_ID}\n`);
  await ensureRole("SUPER_ADMIN", "Full platform authority. Permissions are hardcoded, not stored.");
  const ops = await ensureRole("OPERATIONS_ADMIN", "Day-to-day operations staff. Permissions below are editable by a Super Admin.");

  for (const [permission, enabled] of Object.entries(OPERATIONS_ADMIN_DEFAULTS)) {
    await ensurePermission(ops.name, permission, enabled);
  }

  console.log("\nDone. Review/adjust OPERATIONS_ADMIN permissions in the admin UI or via patchRolePermissions.");
}

main().catch((error) => {
  console.error("\nSeeding failed:", error);
  process.exit(1);
});
