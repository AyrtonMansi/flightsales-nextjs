# FlightSales free listing intake

The integrated deployment serves the public landing page, seller flow and approved support routes while the marketplace stays closed. See [Release and recovery](RELEASE.md) for the only current deployment procedure. The former static branch is suitable for a draft preview. Its historical instructions, the reservation migration alone and public photo copying are obsolete.

## Seller journey

1. Open `/list.html`. Start without an account. The six steps cover rego, aircraft, hours, sale, photos and review. Skip lookup for manual entry. A valid registration is needed for moderation. Check [CASA maintenance](CASA.md) before release.
2. Saving a draft stores one local copy per browser profile, origin and account. A draft saved while signed out stays separate from an existing signed-in draft. On return choose which one to resume. Save explicitly before switching tabs for sign-in. Resume on the same device and hostname. Do not use a shared device. Clearing site data loses drafts. Consent must be given on submission.
3. Sign in by email on the same browser and host. Business accounts require an active ABN. Verification of the business and approval of the public dealer badge are separate decisions.
4. Confirm authority, review the details and submit. A free listing is secured only after the server confirms the reservation and returns a reference. Drafts and email links do not count. No payment or card is required. Retry a failed upload from the same form. Check **Manage my listings** before starting over.
5. Review, edit, withdraw, mark sold or confirm availability there. Edits take effect only once the new upload completes. Resubmission requires review. An approved seller must reconfirm within 48 hours before opening.
6. After opening, this address remains available to manage reservations already in progress. A late approval needs a fresh seller confirmation to publish. Sellers who used a launch email link can choose **Set your marketplace password** with the same email address. Their launch cookie is separate from a marketplace session. Use the dashboard to manage published listings and the normal seller flow to create new ones. During a pause, contact support if a transferred aircraft changes or sells. Do not reopen with stale records.

## Verification

Run a local preview with `python3 -m http.server 3150 --bind 127.0.0.1 --directory launch`. Check a rego, manual fallback, fractional and zero hours, photo ordering, edits and draft recovery. Static previews and protected deployments accept sample data only. No submission or dispatch is verified until the authorised service has been tested end to end.

Buyer notifications use a separate [double opt-in](BUYER-ALERTS.md). Keep the private acquisition desk, financial workbook, operational reports, uploaded photos and raw register outside all public directories.

## Business inventory

Before launch, submit one reservation per aircraft, with individual photo checks and publication consent. Staff can check the linked business in the private review and decide the badge separately. ABN-checked businesses without a badge remain eligible to submit. They appear in an unrestricted public search after approval and opening. Neither the private-owner nor the verified-dealer filter includes them.

The marketplace bulk tool remains closed until opening. A business with an active checked ABN can preview authorised CSV rows. A linked dealership can save them as private drafts, then open Inventory and add photos to each. These drafts confer no pre-launch reservation. Check inventory first if a save result is unclear. Do not reimport rows with uncertain matches.
