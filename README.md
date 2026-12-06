# Terre Botanique

Luxury botanical perfumery website. GitHub Pages-ready storefront source. Spanish customer-facing copy with a French brand identity.

## Deployment

Enable GitHub Pages from the `main` branch, root folder. This repository is intended to host the static storefront. For live Stripe payments, stock management and owner email notifications, deploy the server-side API separately (for example as Cloudflare Workers) and configure private secrets there. Never commit payment keys or admin passwords.

## Motion

Scroll-triggered reveals use IntersectionObserver, with reduced-motion accessibility support. Product cards and editorial imagery use subtle hover movement and staged entrances.


GitHub Pages source: GitHub Actions. Deployment is handled by `.github/workflows/pages.yml`.
