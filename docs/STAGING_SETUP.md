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
| `ADMIN_BOOTSTRAP_EMAIL` | The email for your first Super Admin login. Only needed if you'll check "Bootstrap first Super Admin". |
| `ADMIN_BOOTSTRAP_PASSWORD` | A password (12+ characters) for that account. **Must be a secret, not typed into the workflow's input box** — GitHub masks secrets in logs, it does not mask `workflow_dispatch` input values, and this repo is public. |

Each of the three generated secrets (`SESSION_SIGNING_SECRET`, `PASSWORD_PEPPER`, `NEXORA_SECRET_ENCRYPTION_KEY`) must be unique — never reuse one value for more than one of them.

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

## 4. First login (authenticator setup)

If you checked "Bootstrap first Super Admin", that step only creates the
account with an email/password — it deliberately never generates or prints
a TOTP secret, since this repo is public and nothing secret should go into
a public Actions log.

Instead: open your frontend's admin login page and sign in with the email
and password you put in `ADMIN_BOOTSTRAP_EMAIL`/`ADMIN_BOOTSTRAP_PASSWORD`.
Because no admin anywhere has an active authenticator yet, the login
screen will show a QR code — scan it with any authenticator app (Google
Authenticator, Authy, etc.), enter the 6-digit code, and you're in. Save
the recovery codes shown right after. This bootstrap path only works once,
for the first Super Admin; every other admin gets enrolled normally by an
existing Super Admin from inside the dashboard.

## 5. Re-running later

The workflow is idempotent for provisioning and RBAC seeding — safe to
run again after pulling new backend code. Uncheck "Push function env" on
reruns if you haven't changed any secrets, to avoid unnecessary Function
restarts.
