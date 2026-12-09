#!/usr/bin/env node
/**
 * Compares every attribute in scripts/appwrite-schema.mjs against what
 * actually exists in your Appwrite database, and reports any mismatch
 * (wrong type, e.g. "updatedBy" existing as datetime when it should be
 * string -- usually because a collection pre-existed from an earlier,
 * different setup before provision-appwrite.mjs ever ran).
 *
 * By default this only REPORTS mismatches -- it changes nothing. Pass
 * FIX=true to actually correct them: Appwrite can't change an attribute's
 * type in place, so fixing means deleting the attribute (and therefore any
 * data already stored in it, for every existing document) and recreating
 * it with the correct type. This is safe for the collections this project
 * manages on a fresh staging project, but it is destructive, so it is
 * off by default.
 *
 * Usage:
 *   APPWRITE_ENDPOINT=... APPWRITE_PROJECT_ID=... APPWRITE_API_KEY=... APPWRITE_DATABASE_ID=... \
 *     node scripts/fix-appwrite-schema.mjs            # report only
 *   FIX=true APPWRITE_ENDPOINT=... ... node scripts/fix-appwrite-schema.mjs   # report AND fix
 */

import { Client, Databases } from "node-appwrite";
import { COLLECTIONS } from "./appwrite-schema.mjs";
import { env, createAttribute, waitForAttributesReady, waitForAttributeGone, appwriteTypeFor, updateAttributeRequired } from "./appwrite-helpers.mjs";

const ENDPOINT = env("APPWRITE_ENDPOINT");
const PROJECT_ID = env("APPWRITE_PROJECT_ID");
const API_KEY = env("APPWRITE_API_KEY");
const DATABASE_ID = env("APPWRITE_DATABASE_ID");
const FIX = (process.env.FIX || "").trim().toLowerCase() === "true";

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const databases = new Databases(client);

async function main() {
  console.log(`${FIX ? "Fixing" : "Checking"} schema in database ${DATABASE_ID}\n`);
  let mismatchCount = 0;

  for (const col of COLLECTIONS) {
    let actual;
    try {
      actual = await databases.listAttributes(DATABASE_ID, col.id);
    } catch (error) {
      if (error?.code === 404) {
        console.log(`Collection ${col.id}: does not exist yet (run provision-appwrite.mjs first) — skipping`);
        continue;
      }
      throw error;
    }

    for (const expected of col.attributes) {
      const found = actual.attributes.find((a) => a.key === expected.key);
      if (!found) {
        console.log(`  ${col.id}.${expected.key}: MISSING (run provision-appwrite.mjs to create it)`);
        continue;
      }
      const expectedType = appwriteTypeFor(expected.kind);
      const expectedRequired = expected.required ?? true;

      if (found.type !== expectedType) {
        mismatchCount += 1;
        console.log(`  ${col.id}.${expected.key}: TYPE MISMATCH -- is "${found.type}", should be "${expectedType}"`);
        if (FIX) {
          console.log(`    deleting ${col.id}.${expected.key} ...`);
          await databases.deleteAttribute(DATABASE_ID, col.id, expected.key);
          await waitForAttributeGone(databases, DATABASE_ID, col.id, expected.key);
          console.log(`    recreating ${col.id}.${expected.key} as ${expectedType} ...`);
          await createAttribute(databases, DATABASE_ID, col.id, expected);
          await waitForAttributesReady(databases, DATABASE_ID, col.id);
        }
        continue; // if the type was wrong, required will be re-checked (correctly) on the next run after recreation
      }

      if (Boolean(found.required) !== expectedRequired) {
        mismatchCount += 1;
        console.log(`  ${col.id}.${expected.key}: REQUIRED MISMATCH -- is "${found.required}", should be "${expectedRequired}"`);
        if (FIX) {
          await updateAttributeRequired(databases, DATABASE_ID, col.id, expected, expectedRequired);
        }
      }
    }
  }

  console.log("");
  if (mismatchCount === 0) {
    console.log("No type mismatches found.");
  } else if (FIX) {
    console.log(`Fixed ${mismatchCount} mismatched attribute(s). Any data previously stored in those fields was lost (type change requires delete+recreate).`);
  } else {
    console.log(`Found ${mismatchCount} mismatch(es). Re-run with FIX=true to correct them (this deletes and recreates each mismatched attribute -- any existing values in it will be lost).`);
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error("\nSchema check failed:", error);
  process.exit(1);
});
