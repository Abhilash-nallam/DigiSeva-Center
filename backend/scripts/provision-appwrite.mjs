#!/usr/bin/env node
/**
 * Idempotent Appwrite staging provisioning script.
 *
 * Creates (or verifies) every collection, attribute, and index described in
 * scripts/appwrite-schema.mjs (which mirrors docs/APPWRITE_SCHEMA.md plus the
 * extra collections the backend code needs but the schema doc never listed).
 *
 * IMPORTANT: this only CREATES things that don't exist yet. If a collection
 * or attribute already exists with a different type/shape than expected
 * (e.g. from an earlier manual setup), this script leaves it alone and logs
 * "exists" -- it will NOT fix a wrong type. Run scripts/fix-appwrite-schema.mjs
 * afterward to detect (and optionally correct) mismatches.
 *
 * This talks to the Appwrite API directly -- use the GitHub Actions workflow
 * (docs/STAGING_SETUP.md) rather than a sandboxed/offline environment.
 *
 * Usage:
 *   cd backend && npm install
 *   APPWRITE_ENDPOINT=... APPWRITE_PROJECT_ID=... APPWRITE_API_KEY=... APPWRITE_DATABASE_ID=... \
 *     node scripts/provision-appwrite.mjs
 */

import { Client, Databases } from "node-appwrite";
import { COLLECTIONS } from "./appwrite-schema.mjs";
import { env, ignoreConflict, createAttribute, waitForAttributesReady, createIndex } from "./appwrite-helpers.mjs";

const ENDPOINT = env("APPWRITE_ENDPOINT");
const PROJECT_ID = env("APPWRITE_PROJECT_ID");
const API_KEY = env("APPWRITE_API_KEY");
const DATABASE_ID = env("APPWRITE_DATABASE_ID");

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const databases = new Databases(client);

async function main() {
  console.log(`Provisioning database ${DATABASE_ID} on ${ENDPOINT} (project ${PROJECT_ID})\n`);

  for (const col of COLLECTIONS) {
    console.log(`Collection: ${col.id}`);
    await ignoreConflict(
      databases.createCollection(DATABASE_ID, col.id, col.name, undefined, true, true),
      `collection ${col.id}`,
    );

    for (const attr of col.attributes) {
      await createAttribute(databases, DATABASE_ID, col.id, attr);
    }

    await waitForAttributesReady(databases, DATABASE_ID, col.id);

    for (const index of col.indexes) {
      await createIndex(databases, DATABASE_ID, col.id, index);
    }
    console.log("");
  }

  console.log("Done. Run 'npm run check:schema' next to confirm nothing pre-existed with a different type");
  console.log("(e.g. from manual setup before this script existed).");
  console.log("Reminder: this script does NOT create the documents storage bucket (Free plan allows only one).");
  console.log("Set APPWRITE_DOCUMENTS_BUCKET_ID in your backend env to the bucket you already created, and confirm");
  console.log("public read permissions are OFF for it in the Appwrite console.");
}

main().catch((error) => {
  console.error("\nProvisioning failed:", error);
  process.exit(1);
});
