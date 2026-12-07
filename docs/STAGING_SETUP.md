# Staging setup via GitHub Actions

All Appwrite staging provisioning runs from GitHub's cloud runners via
`.github/workflows/appwrite-staging-setup.yml` — no local machine execution
needed. The workflow is manual-only (`workflow_dispatch`) so it never runs
on a normal push or PR.

## 1. Add repository secrets

GitHub repo → **Settings → Secrets and variables → Actions → New repository
secret**. Add each of these:

| Secret name | Where to find it |
|---|---|
| `APPWRITE_ENDPOINT` | Appwrite console, top of project overview (e.g. `https://sgp.cloud.appwrite.io/v1`) |
| `APPWRITE_PROJECT_ID` | Appwrite console, project overview |
| `APPWRITE_API_KEY` | Appwrite console → **API Keys** → create one with Databases + Functions read/write scopes |
| `APPWRITE_DATABASE_ID` | Appwrite console → **Databases** → your database |
| `APPWRITE_DOCUMENTS_BUCKET_ID` | Appwrite console → **Storage** → your bucket |
| `APPWRITE_FUNCTION_ID` | Appwrite console → **Functions** → `digiseva-api` → the ID shown at the top (not the name) |
| `SESSION_SIGNING_SECRET` | Generate: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` |
| `PASSWORD_PEPPER` | Generate the same way — must be a **different** random value |
| `NEXORA_SECRET_ENCRYPTION_KEY` | Generate the same way — a **third** different random value |
| `ALLOWED_ORIGINS` | Your frontend's URL(s), comma-separated (e.g. the `digiseva-staging-front-end` site URL) |

Each of the three generated secrets must be unique — never reuse one value
for more than one of them.

## 2. Run the workflow

GitHub repo → **Actions** tab → **Appwrite staging setup** (left sidebar) →
**Run workflow**. In the box, type exactly:

```
provision-staging
```

Leave the three checkboxes on (provision / seed RBAC / push function env)
for a first run. The job will:

1. Type-check and test the backend
2. Create every database collection/attribute/index from
   `docs/APPWRITE_SCHEMA.md` (safe to re-run — it skips anything that
   already exists)
3. Seed `admin_roles` / `admin_permissions` defaults
4. Push the secrets above onto the `digiseva-api` Function's environment

Watch the run's log, or check the **Summary** tab afterward.

## 3. Redeploy the Function

Appwrite doesn't apply new Function variables to an already-running
deployment automatically. In the Appwrite console → **Functions** →
`digiseva-api` → **Deployments**, click **Redeploy** (or **Activate** on
the latest deployment) so it picks up the new environment variables.

## 4. Re-running later

The workflow is idempotent for provisioning and RBAC seeding — safe to
run again after pulling new backend code. Uncheck "Push function env" on
reruns if you haven't changed any secrets, to avoid unnecessary Function
restarts.
