# Launch checklist — Terre Botanique

## Current site
The static storefront is in `index.html`. GitHub Actions is configured to publish the repository root to GitHub Pages after Pages is enabled for this repository.

## Enable GitHub Pages
1. Open **Settings → Pages** in this repository.
2. Under **Build and deployment**, choose **GitHub Actions** as the source.
3. Save. The workflow named **Deploy Terre Botanique to GitHub Pages** will publish on the next push to `main`.
4. Check the Actions tab for a successful deployment and use the URL shown by the Pages environment.

## Product photographs and logo
The current visual build uses the approved campaign image in the hero and temporary editorial photography for the collection and botanical mood section. Replace these with the owner's original logo and product photographs before treating the catalogue as final. Do not invent product names, sizes, notes, prices or availability.

## Stripe
A Stripe Payment Link has been supplied for one perfume. It must only be assigned to the matching product once the owner confirms the exact perfume name/photo it belongs to. Never put Stripe secret keys in this repository or in browser JavaScript. A Payment Link can be linked from a product's purchase button once the mapping is confirmed.

## Owner order emails
The owner's email address is private configuration and must not be printed into public HTML. Stripe can send payment notifications to the account owner when configured in the Stripe Dashboard. For custom order emails, use a server-side webhook that verifies Stripe's signature and sends the notification through an email provider. GitHub Pages is static hosting and cannot safely store API keys or run a private webhook.

## Before accepting real orders
- Confirm all product names, photos, descriptions, sizes and prices with the owner.
- Confirm which product the supplied Payment Link belongs to.
- Configure Stripe's successful-payment notifications in the owner's Stripe account.
- If custom emails are required, deploy a server-side webhook separately and store all secrets there.
- Add the legal business identity, shipping/returns information and privacy/cookie information supplied by the owner. Do not invent legal details.
- Test the complete purchase flow with Stripe test mode before switching to live payments.
