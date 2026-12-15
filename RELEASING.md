# Releasing

Releases are automated. A release goes out when a PR that changes the
version in `src/manifest.json` is merged to `main`. Other merges don't change
the version, so they don't ship.

## Shipping a release

1. **Open the release PR.** Go to Actions → **Prepare release** → **Run
   workflow**, and pick `patch` (fixes only), `minor` (new features or new
   courts), or `major`. It opens a PR titled `feat(packaging): Release X.Y.Z`
   that:
   - bumps the version in `src/manifest.json` and `package.json`, and
   - moves everything under "Upcoming" in `CHANGES.md` into a new
     `### X.Y.Z (date)` section.

   It refuses to run if "Upcoming" has no entries. You can also do the same
   thing locally with `node scripts/bump-version.mjs patch` and open the PR
   yourself.
2. **Check it.** Do the [manual QA tests][qa] on the release branch and
   read the release notes in the PR. Fix anything on the branch.
3. **Merge it.** The **Release** workflow then:
   - runs the tests and builds the Chrome and Firefox zips,
   - tags the commit `X.Y.Z` and creates a GitHub release with the zips, a
     source zip, build provenance, and the notes from `CHANGES.md`,
   - uploads to the Chrome Web Store and Firefox Add-ons, for each store
     whose secrets are configured. Unconfigured stores are skipped with a
     warning.
4. **Store review.** Each store reviews the update; it usually goes live
   within hours to a few days. Nothing to do unless a store emails.
5. **Optional:** give the GitHub release a fun title. It's created with the
   version number as its title.

The release PR's tests are started by the Prepare release workflow itself,
because GitHub doesn't run workflows for pushes made by GitHub Actions. If
the required checks still show "Expected — waiting for status", start them
from Actions → **Karma tests** → **Run workflow** on the release branch, or
merge with admin bypass: the Release workflow runs the full test suite
before it publishes anything.

## Re-running or publishing to one store

Run Actions → **Release** → **Run workflow** on `main`. It publishes the
version that's on `main`, rebuilding it from its tag if it's already been
released. Pick a single store to retry just that one. Every step is safe to
repeat: the GitHub release is reused, and a store that already has the
version is skipped.

Common reasons a publish job fails (its log shows the store's response):

- **The previous version is still in review.** Chrome refuses uploads while
  a version is in review. Wait for it to finish, then re-run.
- **A credential was revoked.** See [Store setup](#store-setup-one-time).
- **The store rejects the version as a duplicate.** Stores never accept a
  version number twice. Fix forward with a new release.

To pull a bad release, use each store's dashboard. Chrome's can roll back
to the previous version. On AMO, disable the bad version, then ship a fix.

## Store setup (one time)

All secrets go in the GitHub **environment** named `stores`, not in
repository secrets, so only the publish jobs can read them. Create it at
Settings → Environments → **New environment** → `stores`, and under
**Deployment branches and tags** allow only `main`.

### Chrome Web Store

Publishing is keyless: GitHub Actions signs in to Google with a short-lived
identity token (Workload Identity Federation), so there's no key file or
refresh token to leak or expire. Google only accepts tokens from this
repository's `stores` environment on `main`.

1. In <https://console.cloud.google.com>, create (or pick) a project and
   open **Cloud Shell**.
2. Paste this, with the project ID on the first line:

   ```sh
   PROJECT=recap-extension-publish
   gcloud config set project $PROJECT
   NUMBER=$(gcloud projects describe $PROJECT --format='value(projectNumber)')
   gcloud services enable chromewebstore.googleapis.com iam.googleapis.com \
     iamcredentials.googleapis.com sts.googleapis.com
   gcloud iam service-accounts create cws-publish --display-name='Chrome Web Store publish'
   gcloud iam workload-identity-pools create github --location=global
   # Only this repo (by numeric ID, so a renamed or re-created repo can't
   # match), only its `stores` environment, only on main.
   gcloud iam workload-identity-pools providers create-oidc recap-chrome \
     --location=global --workload-identity-pool=github \
     --issuer-uri=https://token.actions.githubusercontent.com \
     --attribute-mapping=google.subject=assertion.sub,attribute.repository_id=assertion.repository_id \
     --attribute-condition="assertion.repository_id=='8993108' && assertion.repository_owner_id=='6012898' && assertion.environment=='stores' && assertion.ref=='refs/heads/main'"
   gcloud iam service-accounts add-iam-policy-binding \
     cws-publish@$PROJECT.iam.gserviceaccount.com \
     --role=roles/iam.workloadIdentityUser \
     --member="principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/attribute.repository_id/8993108"
   echo "CWS_WORKLOAD_IDENTITY_PROVIDER: projects/$NUMBER/locations/global/workloadIdentityPools/github/providers/recap-chrome"
   echo "CWS_SERVICE_ACCOUNT: cws-publish@$PROJECT.iam.gserviceaccount.com"
   ```

   The service account needs no project roles.
3. In the [Chrome Web Store dashboard][cws] → **Account**, add the service
   account's email (the last line printed) as the API service account. Make
   sure the dashboard is switched to the publisher that owns RECAP.
4. Add these `stores` environment secrets:
   - `CWS_WORKLOAD_IDENTITY_PROVIDER`: the first value printed above.
   - `CWS_SERVICE_ACCOUNT`: the second value printed above.
   - `CWS_PUBLISHER_ID`: the publisher ID shown in the dashboard.
   - `CWS_EXTENSION_ID`: `oiillickanjlaeghobeeknbddaonmjnc`.

If a publish fails with HTTP 403 "Permission denied on resource
'publishers/…/items/…'", the item isn't owned by the publisher in
`CWS_PUBLISHER_ID`, or the service account isn't saved on that publisher's
**Account** page.

### Firefox Add-ons (AMO)

Create credentials at <https://addons.mozilla.org/developers/addon/api/key/>
with an account that's a developer of RECAP, and add these `stores`
environment secrets:

- `AMO_JWT_ISSUER`: the "JWT issuer", like `user:12345:67`.
- `AMO_JWT_SECRET`: the "JWT secret".

## Notes

- The publish scripts in `scripts/publish/` use only Node built-ins, and
  the publish jobs never run `npm install`, so no third-party package code
  runs where a store secret is visible. Keep it that way.
- The scripts were written against each store's API documentation and
  mirror ones already in use for another extension, but couldn't be run
  against RECAP's listings before the secrets existed. Watch the first
  automated release.
- Safari isn't published by this workflow.

[qa]: https://github.com/freelawproject/recap/wiki/QA-Testing
[cws]: https://chrome.google.com/webstore/devconsole
