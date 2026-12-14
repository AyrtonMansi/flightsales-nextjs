# Private FlightSales demonstration

This build only serves the coming-soon page, its assets, the local draft wizard and the projected aircraft specifications. The gated form can never reserve an aircraft. Use synthetic details, keep drafts off shared devices and delete demo drafts when finished. The site can neither confirm a verified seller nor count towards the opening threshold.

## Verify the isolated build

Run from the repository root on Node 24. Choose a new disposable working directory outside the repository. Never write output over a previous build.

```sh
node --test scripts/launch/private-preview.test.cjs
umask 077
stage="$(mktemp -d)"
mkdir "$stage/.vercel"
node scripts/launch/private/build.cjs "$stage/.vercel/output"
```

Review the explicit file list in the builder. The only deployment content is a single function with the allowed landing assets packaged inside it. There is no public static folder, Next application, API backend or cron schedule. Keep environment files, checkout metadata and customer data out of the staging directory. The application reads the existing production `SITE_PASSWORD` at runtime. Its absence closes the preview. This shared password has appeared in history. Use the gate only for non-sensitive demonstration material and obtain separate approval before replacing it.

Use the existing project link in this temporary directory, check team, project and target independently and record the last known safe private deployment. Stage with Vercel CLI using `deploy --prebuilt --prod --skip-domain` from the temporary directory. Test that exact staged URL with authorised Vercel access. Promote only an authorised, tested private build. Do not use a normal deployment from the repository root to refresh this preview. That would switch release modes.

## Check each domain

- Anonymous visits to `/`, `/index.html` and `/list.html` show only the password form. Direct requests for `/list.js`, `/assets/search.webp` and `/registry/D.json` return 401. All responses should be marked private, no-store and noindex.
- `/buy`, `/admin`, `/operations/intake`, `/sitemap.xml` and backend routes return 404 before sign-in. The sole public crawler file disallows all crawling.
- Enter the existing password privately in the browser. Verify the private banner, animation and device-only form. Try an aircraft code with a current register match. The register stops suggesting data after 31 days. Manual entry stays available. The signed-in `/api/account` response deliberately selects offline preview mode. No production account is created.
- Use **Lock preview** to clear the current browser session on this host, then revisit the form directly. Repeat on the other host. A four-hour host-bound session does not move between hosts. Locking leaves locally saved drafts on that device.
- For a regression, with owner authorisation promote the last verified private build and repeat the anonymous and owner checks. Keep the integrated marketplace and email jobs disabled. Preserve the logs without recording passwords or cookies.

## Transition to intake

A private demonstration does not satisfy the code-first migration requirement. The next step needs a separate decision to replace the private release, commercial hosting clearance and [the integrated release sequence](RELEASE.md). Confirm the integrated closed-market deployment before any approved production SQL. A real seller entitlement requires an authenticated submission with a stored reference and accountable review. Do not invite sellers until that journey, support and delivery work on the intended host.
