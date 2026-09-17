# PSD Template Customizer (AEM Assets Details Panel)

This App Builder extension (`aem/assets/details/1`, source in
[`src/aem-assets-details-1`](../src/aem-assets-details-1)) adds a custom panel
to the right-hand details rail of the **AEM Assets** UI. It lets approved
users pick a PSD template asset and generate a customized output rendition
(background, product/hero image, and logo swapped in) via the Photoshop API,
without leaving AEM Assets.

## Where it shows up

The panel is registered as a `detailSidePanel` extension
(see `ExtensionRegistration.js`) and appears in the asset details view for
**any** asset the user has selected in AEM Assets. However, the panel only
renders its intake form if the currently selected asset meets specific
criteria — otherwise it shows a message explaining why it isn't available.

## Access & eligibility checks

Every time the panel loads for a given asset, it runs checks, in this order,
before showing the intake form:

1. **User group membership — `PSD_Templates`**
   - The panel calls the `check-group` action (`actions/check-group`) with the
     logged-in user's IMS access token.
   - The action exchanges the app's UMAPI service credentials for a service
     token, resolves the caller's email from their IMS profile, and queries
     the Admin Console User Management API
     (`GET /v2/usermanagement/organizations/{orgId}/users/{email}`).
   - Access is granted only if the user's `groups` list includes
     `PSD_Templates`. If not, the panel shows:
     *"You do not have access to this extension. Please contact your
     administrator to be added to the PSD_Templates group."*
   - The result is cached in `localStorage` for 1 hour
     (`aempsdtemplates_group_check`) to avoid repeated UMAPI calls, and a
     UMAPI `429` (rate limited) response is surfaced to the user with a
     "try again in X" message instead of a hard failure.

2. **Asset type — must be a PSD**
   The panel only makes sense for Photoshop (`.psd`) source files. Non-PSD
   assets do not qualify as templates.

3. **Template metadata flag**
   - The panel posts the asset ID to a Fusion (Adobe I/O integration
     pipeline) webhook to fetch the asset's metadata.
   - It is considered a valid template **only if** the metadata field
     `xmp:TemplateUse` is exactly `"psd_template"`.
   - If this metadata isn't present/matching, the panel shows: *"Current
     Asset is not a PSD Template"*.

Only when the user passes the group check **and** the selected asset is a PSD
with `xmp:TemplateUse: psd_template` does the intake form appear.

## The intake form

Once eligible, the user sees a form to customize the template:

- **Background image** — picked from `/content/dam/Josh PSD Templates/Backgrounds`
- **Hero / product image** — picked from `/content/dam/Josh PSD Templates/Heros`
- **Logo image** — picked from `/content/dam/Josh PSD Templates/Logos`
- **Output file name** — the name for the generated rendition
- **Output destination folder** in AEM DAM where the result should be saved
  (defaults to `/Josh PSD Templates/Outputs` if left blank)

Each image field opens an embedded **AEM Assets file picker** (the
`PureJSSelectors` asset selector, rendered in-panel) scoped to its respective
folder above, so users pick real assets straight out of AEM Assets rather
than uploading files.

## Submission & rendering pipeline

On submit, the panel does **not** call Photoshop APIs directly. Instead it
POSTs a JSON payload (template asset UUID, chosen image UUIDs, target output
name/destination, and the user's IMS access token) to an Adobe Fusion webhook
that fronts the automation pipeline. That pipeline:

1. Receives the PSD template UUID and the three selected image UUIDs.
2. Invokes the **Adobe Photoshop API** to open the PSD template and replace
   the background, hero/product, and logo layers with the selected images.
3. Renders/exports the final output file.
4. Saves the resulting asset back into AEM Assets, in the destination folder
   the user specified on the form (under `/content/dam` in the DAM,
   defaulting to `/Josh PSD Templates/Outputs`), using the file name the
   user provided.

The panel shows a success toast ("Template Rendition Submitted") immediately
after the webhook accepts the request — actual PSD rendering happens
asynchronously in the pipeline, not synchronously in the browser session.

## Key implementation notes / nuances

- Group check, PSD-type check, and template metadata check all must pass
  independently; failing any one blocks the form and shows a specific
  explanatory message instead of a generic error.
- The `PSD_Templates` group name and `xmp:TemplateUse: psd_template`
  metadata value are hardcoded expectations — assets or users must be
  configured to match exactly.
- Asset picker folder roots (`Heros`, `Backgrounds`, `Logos`) are hardcoded
  paths in `Panel.js`; moving/renaming those DAM folders requires a code
  change.
- The `check-group` action requires `UMAPI_CLIENT_ID`, `UMAPI_CLIENT_SECRET`,
  and `UMAPI_ORG_ID` to be configured (see `.env`/`app.config.yaml` inputs) —
  without them it fails closed (`hasAccess: false`).
