#!/usr/bin/env node
/**
 * Pushes environment variables onto an Appwrite Function via the API.
 * Designed to run from GitHub Actions, reading values from repo secrets —
 * no one needs to paste anything into the Appwrite console by hand.
 *
 * Required env vars when running this script:
 *   APPWRITE_ENDPOINT, APPWRITE_PROJECT_ID, APPWRITE_API_KEY  (as usual)
 *   APPWRITE_FUNCTION_ID   <- the digiseva-api Function's ID (not its name)
 *
 * Everything else in VARIABLES_TO_SET below is read from the current
 * process environment and, if present, written onto the Function as a
 * (secret) variable. Anything not set here is left untouched on the
 * Function -- this script never deletes a variable.
 */
import { Client, Functions } from "node-appwrite";

function env(name, required = true) {
  const value = process.env[name]?.trim();
  if (required && !value) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

const ENDPOINT = env("APPWRITE_ENDPOINT");
const PROJECT_ID = env("APPWRITE_PROJECT_ID");
const API_KEY = env("APPWRITE_API_KEY");
const FUNCTION_ID = env("APPWRITE_FUNCTION_ID");

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(API_KEY);
const functions = new Functions(client);

// Key -> whether Appwrite should mark it "secret" (hidden in the console after save).
const VARIABLES_TO_SET = {
  APPWRITE_ENDPOINT: false,
  APPWRITE_PROJECT_ID: false,
  APPWRITE_API_KEY: true,
  APPWRITE_DATABASE_ID: false,
  APPWRITE_DOCUMENTS_BUCKET_ID: false,
  SESSION_SIGNING_SECRET: true,
  PASSWORD_PEPPER: true,
  NEXORA_SECRET_ENCRYPTION_KEY: true,
  ALLOWED_ORIGINS: false,
};

async function main() {
  console.log(`Setting variables on function ${FUNCTION_ID}\n`);
  const existing = await functions.listVariables(FUNCTION_ID);

  for (const [key, secret] of Object.entries(VARIABLES_TO_SET)) {
    const value = process.env[key]?.trim();
    if (!value) {
      console.log(`  skip: ${key} (not set in this run's environment)`);
      continue;
    }
    const current = existing.variables.find((v) => v.key === key);
    if (current) {
      // Appwrite rejects flipping an existing variable from secret -> non-secret
      // ("Secret variables cannot be marked as non-secret"). Once a variable is
      // secret, leave it secret; never downgrade it on update.
      const keepSecret = current.secret || secret;
      await functions.updateVariable(FUNCTION_ID, current.$id, key, value, keepSecret);
      console.log(`  updated: ${key}${current.secret && !secret ? " (kept as secret -- was already secret)" : ""}`);
    } else {
      await functions.createVariable(FUNCTION_ID, key, value, secret);
      console.log(`  created: ${key}`);
    }
  }

  console.log("\nDone. Redeploy (or activate the latest deployment) in Appwrite for the Function to pick up new variables.");
}

main().catch((error) => {
  console.error("\nSetting function variables failed:", error);
  process.exit(1);
});
