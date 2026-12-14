# FlightSales landing release

The `codex/coming-soon` branch packages the static contents of `launch/` in the existing
`flightsales-nextjs` project. Keep the marketplace branch and this release separate.
The root Vercel configuration on this branch skips dependency installation and the
Next.js build. The only public files are the HTML, styles, JavaScript and assets in
`launch/`. It has no API routes, database, mail sender or cron schedule.

## Review

1. Serve the folder locally with `python3 -m http.server 3150 --bind 127.0.0.1 --directory launch`.
2. Check the two-second screenshot cycle and the Smart Search examples. Check
   reduced motion, keyboard navigation, swipe, zoom and the listing help dialog.
3. Visit `/?src=club&campaign=launch#support`. A private or dealer request is
   independent of the optional marketing permission. Use channel codes only.
   No customer identifiers belong in a URL. The visitor sends their own email.
4. Keep `data-inbox="pending"` until the dedicated mailbox has passed an external
   receive, send and reply test. After that change the attribute on the help dialog
   to `data-inbox="verified"`, check the recipient, subject and consent behaviour
   again, then publish that verified version before inviting new sellers.
5. On the protected preview confirm the home page and assets load, and that
   `/buy`, `/admin`, `/api/health` and the marketplace's scheduled routes are absent.

## Release and return

Record the current production deployment in Vercel before promotion. Publish only
the reviewed static deployment. This temporarily stops marketplace routes and jobs
on the project. A production deployment from the project's main branch can replace
the landing page. Keep marketplace changes in review until the production rollout
is approved. Check the apex and www hostnames after any production change.

Use the previous deployment in Vercel for rollback if required. When opening
the marketplace, use its original Next.js configuration and cron schedules,
then follow the code-first sequence and approval steps in OPERATIONS.md.
Do not carry the temporary static output settings into the marketplace release.
