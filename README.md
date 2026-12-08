# React + Vite

This template provides a minimal setup to get React working in Vite with HMR and some ESLint rules.

Currently, two official plugins are available:

- [@vitejs/plugin-react](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react) uses [Oxc](https://oxc.rs)
- [@vitejs/plugin-react-swc](https://github.com/vitejs/vite-plugin-react/blob/main/packages/plugin-react-swc) uses [SWC](https://swc.rs/)

## React Compiler

The React Compiler is not enabled on this template because of its impact on dev & build performances. To add it, see [this documentation](https://react.dev/learn/react-compiler/installation).

## Expanding the ESLint configuration

If you are developing a production application, we recommend using TypeScript with type-aware lint rules enabled. Check out the [TS template](https://github.com/vitejs/vite/tree/main/packages/create-vite/template-react-ts) for information on how to integrate TypeScript and [`typescript-eslint`](https://typescript-eslint.io) in your project.

## Phase 7 — Google Forms project verification

### Supabase

1. In the intended project, open **SQL Editor → New query** and run `supabase/phase7_projects.sql` once after the Phase 6 migrations. Use only this new migration. It preserves older records and disables the previous manual submission RPC for application users.
2. Generate a random secret of at least 32 characters. For example, use `openssl rand -hex 32` where OpenSSL is installed. In **Edge Functions → Secrets**, store it as `FORMS_WEBHOOK_SECRET`. Keep the value out of Git and all `VITE_*` variables.
3. From the repository root, deploy the function with the Supabase CLI:

   ```sh
   supabase functions deploy google-form-submission --project-ref YOUR_PROJECT_REF --no-verify-jwt
   ```

   The function verifies an HMAC over the request and uses Supabase's built-in server-only `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. The webhook URL is `https://YOUR_PROJECT_REF.supabase.co/functions/v1/google-form-submission`.
4. Verify that `project_notifications`, `submissions`, and `certificates` are in the `supabase_realtime` publication. The migration adds them when that publication exists. Confirm that the `fixton-project-assignments` bucket is private. The dashboard automatically refreshes if Realtime is unavailable.
5. Deploy the updated Vite frontend. The browser continues using its existing publishable key.

### Each Google Form

1. In Forms **Settings → Responses**, set **Collect email addresses** to **Verified**. Allow the intended students to respond, publish the form, and turn off **Allow response editing** and **Limit to 1 response** so corrections can be submitted as a new response.
2. Add a required **Short answer** question named **Fixton submission token**. Ask students to leave the prefilled value alone. A response entered manually without a valid token cannot create a portal submission.
3. Open the form-bound Apps Script editor. Copy in `supabase/google-forms/Code.gs`. Under **Project Settings**, enable viewing `appsscript.json` and copy in the supplied manifest. Enable **Google Forms API** in the Google Cloud project linked to Apps Script. If the default project cannot be managed in Cloud Console, link a standard Google Cloud project, enable the API there, and configure its OAuth consent screen for the script owner. Authorize the script as the form owner.
4. Run `listFixtonTextItems`. In **Project Settings → Script Properties**, set `FIXTON_TOKEN_ITEM_ID` to the logged item ID, `FIXTON_WEBHOOK_URL` to the function URL, and `FIXTON_WEBHOOK_SECRET` to the same secret stored in Supabase. Restrict form and script editing to trusted operators.
5. Run `printFixtonFormSetup`. It logs the editor form ID, respondent URL, token **entry ID**, and response-review URL. The entry ID is separate from the Apps Script item ID. In **Admin → Domains → Manage domain → Final Project**, enter those values and upload the assignment PDF or provide an HTTPS PDF URL. Admins need Google Forms access to open the responses link.
6. Run `installFixtonTriggers` once as the owner. Check **Triggers** for `onFixtonFormSubmit` (from form, on submit) and `recoverFixtonFormResponses` (every five minutes). Configure one bound script and trigger owner per form.

### Verify and recover

- Use a verified student whose Supabase email matches their signed-in Google account. Complete a published course, choose **Submit Final Project**, and submit the prefilled form. Opening the form alone should create neither a submission nor a notification. After submission, check **Pending Review** and the admin bell.
- Request a correction with feedback, submit again using the new link, and approve the verified response. After sending the certificate outside Fixton, use **Certificates → Mark Certificate as Issued** and optionally record a reference.
- For delivery failures, check **Apps Script → Executions**. Recovery re-reads saved Google responses and advances its checkpoint only after acceptance, duplicate acknowledgement, or a permanent validation rejection. To replay one saved response, set `FIXTON_REPLAY_RESPONSE_ID` and run `replayFixtonFormResponse`. The response ID appears in delivery logs and duplicate deliveries create no additional notification. A transient error pauses the batch until the next run.
- Keep **Verified** collection enabled for the entire intake period. The script checks the current Forms API setting before forwarding. Google exposes the collection mode at the form level. If the script detects non-verified collection, forwarding pauses. Restore the setting, rerun `installFixtonTriggers`, and ask affected students to resubmit with a fresh link. The script excludes submissions before its verified collection window.
- Tokens are valid for 48 hours from issuance. An eligible response entered before expiry can be recovered for up to 30 days. Notification read state is shared by admins, and marking a notification read retains its history. The Google review link opens the form's responses tab. Use the displayed response ID to correlate a particular submission.

## Phase 8 — Deploy the portal to Vercel

### Prepare GitHub

1. Create an empty GitHub repository. If this folder is already a Git repository, use its existing history and remote. Otherwise, initialize it with `git init -b main` from the project root.
2. Review ignored files before committing. Run `git status --short --ignored` and `git check-ignore .env.local node_modules/`. Expect the real environment files and installed packages to be ignored. Run `git ls-files -- ".env*" "*.env*" "node_modules/**"` and inspect the result for any files already tracked. Ignore rules do not remove files from existing history. If a secret was ever committed, rotate it and resolve the history before pushing.
3. Stage the reviewed project files, then run `git diff --cached --name-only` and `git diff --cached` before committing. Include the npm lockfile and `vercel.json`. Keep real environment files and secret exports out of the commit.
4. Commit the changes. For a new remote, run `git remote add origin https://github.com/YOUR_ACCOUNT/YOUR_REPOSITORY.git`, then `git push -u origin main`. If a remote already exists, verify it with `git remote -v` and use the correct branch. A connected Vercel project may deploy on push, so check for an existing connection before you push.

### Configure Vercel when ready to deploy

1. Open **Vercel Dashboard → Add New → Project** and import the GitHub repository. Select the **Vite** framework preset and the repository root containing `package.json` and `vercel.json`. Use Node.js **24.x**, build command `npm run build`, and output directory `dist`. Keep the lockfile committed.
2. Add these variables for **Production** before deploying. Add them for **Preview** only if you intend those builds to use the configured Supabase project.

   | Variable | Value |
   | --- | --- |
   | `VITE_SUPABASE_URL` | The existing project's HTTPS base URL, such as `https://YOUR_PROJECT_REF.supabase.co`. |
   | `VITE_SUPABASE_PUBLISHABLE_KEY` | The existing project's publishable key, starting with `sb_publishable_`. |

   Vite includes client-side variables in the browser bundle. Treat these two values as public configuration. Keep the service-role key in Supabase Edge Functions and the webhook signing secret in Supabase Edge Function Secrets and Apps Script properties. No server secret is required in Vercel. After changing a build-time variable, redeploy to apply it.
3. Deploy the Vite project. The rewrite serves `index.html` for React Router deep links. Supabase, the deployed Google Forms webhook, and Apps Script continue to use their existing endpoints.

### Configure Supabase Auth for the deployed origin

1. In the existing Supabase project, open **Authentication → URL Configuration**. Set **Site URL** to the primary Vercel or custom domain, for example `https://YOUR_PORTAL.vercel.app`.
2. Add the exact confirmation redirect URL `https://YOUR_PORTAL.vercel.app/login`. If you use a custom domain, add its exact `/login` URL. Keep any redirect URLs still in use, such as `http://localhost:5173/login` for local signup. For a preview deployment that needs email confirmation, allow its exact HTTPS `/login` URL.
3. The app already builds signup and resend redirects from the browser's current origin. Verify this with a new test account or verification resend from the deployed hostname. Refresh a student deep link and an admin deep link, then verify the role guards, course playback, and existing project workflow.

References: [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite), [Vercel environment variables](https://vercel.com/docs/environment-variables), [Supabase Auth redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls).
