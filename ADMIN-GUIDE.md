# Terre Botanique — owner Atelier guide

The Atelier is the private business dashboard for the store owner.

## Access
Open the store and use the Atelier entry point. The rebuilt frontend uses a username and password. The username is configured as the Supabase Edge Function secret `OWNER_LOGIN_USERNAME`; the password belongs to the owner Supabase Auth account identified by `OWNER_LOGIN_EMAIL`.

A successful sign-in also checks the user's membership in `public.admin_users`. An Auth account that is not explicitly authorised is not an Atelier administrator.

## Catalogue
The catalogue is stored in Supabase, not in the visitor's browser. The owner can create, edit, publish or unpublish products, set prices and stock, and upload product photography. Story, fragrance notes, ingredients, wearing guidance, volume, concentration, mood, occasion and tags are supported by the backend schema for the detailed product presentation and discovery filters.

Do not publish a product until its name, price, description, availability and commercial details have been confirmed.

## Homepage
Homepage content is stored in `public.site_settings`. The owner can update translated hero copy, story copy, the announcement bar, campaign image and campaign video. Saving a valid update publishes it for all visitors.

## Orders
Only orders confirmed by the signed Stripe webhook are marked as paid. The owner can see the order number, products, quantity, total, customer contact, shipping address, email-delivery status and fulfilment status. The owner can retry customer and owner emails for paid orders.

## Security
- Never share the owner password.
- Never put a Supabase service-role/secret key, Stripe secret key or Resend API key in the frontend.
- Use Stripe test mode until the owner has completed the full test checklist.
- Keep the Resend sender address on a domain verified by the business owner.

For installation and first-time configuration, follow `SUPABASE-SETUP.md`.
