// Shared helpers for talking to the Appwrite Databases API, used by both
// provision-appwrite.mjs and fix-appwrite-schema.mjs so attribute-creation
// logic never has to be kept in sync by hand across two files.

export function env(name, required = true) {
  const value = process.env[name]?.trim();
  if (required && !value) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

export async function ignoreConflict(promise, label) {
  try {
    await promise;
    console.log(`  ok: ${label}`);
    return true;
  } catch (error) {
    if (error?.code === 409) {
      console.log(`  exists: ${label}`);
      return false;
    }
    console.error(`  FAILED: ${label} -> ${error?.message || error}`);
    throw error;
  }
}

export async function createAttribute(databases, databaseId, collectionId, attr) {
  const label = `${collectionId}.${attr.key} (${attr.kind})`;
  const required = attr.required ?? true;
  switch (attr.kind) {
    case "string":
      return ignoreConflict(
        databases.createStringAttribute(databaseId, collectionId, attr.key, attr.size, required, undefined, attr.array ?? false),
        label,
      );
    case "integer":
      return ignoreConflict(
        databases.createIntegerAttribute(databaseId, collectionId, attr.key, required, undefined, undefined, undefined, attr.array ?? false),
        label,
      );
    case "boolean":
      return ignoreConflict(
        databases.createBooleanAttribute(databaseId, collectionId, attr.key, required, undefined, attr.array ?? false),
        label,
      );
    case "datetime":
      return ignoreConflict(
        databases.createDatetimeAttribute(databaseId, collectionId, attr.key, required, undefined, attr.array ?? false),
        label,
      );
    default:
      throw new Error(`Unknown attribute kind: ${attr.kind}`);
  }
}

export async function waitForAttributesReady(databases, databaseId, collectionId, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const list = await databases.listAttributes(databaseId, collectionId);
    const pending = list.attributes.filter((a) => a.status !== "available");
    if (pending.length === 0) return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  console.warn(`  WARNING: ${collectionId} attributes still processing after ${timeoutMs}ms.`);
}

/** Polls until a given attribute key is no longer present (used after a delete). */
export async function waitForAttributeGone(databases, databaseId, collectionId, key, timeoutMs = 60000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const list = await databases.listAttributes(databaseId, collectionId);
    if (!list.attributes.some((a) => a.key === key)) return;
    await new Promise((r) => setTimeout(r, 1500));
  }
  throw new Error(`Timed out waiting for ${collectionId}.${key} to be deleted.`);
}

export async function createIndex(databases, databaseId, collectionId, index) {
  const label = `${collectionId} index ${index.key}`;
  return ignoreConflict(
    databases.createIndex(databaseId, collectionId, index.key, index.type, index.attributes),
    label,
  );
}

/** Maps our schema's attribute "kind" to the "type" string Appwrite's API reports back. */
export function appwriteTypeFor(kind) {
  return kind; // our kind names (string/integer/boolean/datetime) already match Appwrite's own.
}

/**
 * Updates just the required/optional flag on an attribute, in place --
 * unlike a type change, Appwrite supports this without deleting the
 * attribute (no data loss).
 */
export async function updateAttributeRequired(databases, databaseId, collectionId, attr, required) {
  const label = `${collectionId}.${attr.key} required -> ${required}`;
  // The SDK's update*Attribute methods throw client-side on a literal
  // "undefined" xdefault regardless of `required` -- despite the type
  // signature marking it optional. Always pass an explicit null (no
  // default value either way) to satisfy that check.
  const xdefault = null;
  switch (attr.kind) {
    case "string":
      await databases.updateStringAttribute(databaseId, collectionId, attr.key, required, xdefault, attr.size);
      break;
    case "integer":
      await databases.updateIntegerAttribute(databaseId, collectionId, attr.key, required, xdefault);
      break;
    case "boolean":
      await databases.updateBooleanAttribute(databaseId, collectionId, attr.key, required, xdefault);
      break;
    case "datetime":
      await databases.updateDatetimeAttribute(databaseId, collectionId, attr.key, required, xdefault);
      break;
    default:
      throw new Error(`Unknown attribute kind: ${attr.kind}`);
  }
  console.log(`  ok: ${label}`);
}
