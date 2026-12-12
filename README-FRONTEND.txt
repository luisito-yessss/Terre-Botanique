TERRE BOTANIQUE — FRONTEND PACKAGE
================================

This ZIP contains the complete public-facing website files.

CONTENTS
--------
index.html              Main luxury storefront
product.html            Dedicated perfume detail page
privacy.html             Privacy information template
terms.html               Terms of sale template
shipping-returns.html    Shipping and returns template
app.js                   Storefront, basket, language and Atelier interface
backend-config.js        Public Supabase configuration placeholders
products.json            Static preview catalogue
assets/                  Original Terre Botanique logo and 15 perfume images

DEPLOY THE FRONTEND
-------------------
1. Extract the ZIP.
2. Upload the CONTENTS of the extracted folder to the root / public folder of your static website host.
3. Keep the assets folder and its files in the same relative location.
4. Set index.html as the site's default document.
5. Open the public site and check the home page, product detail page, language switcher and images.

You can deploy this folder to GitHub Pages, Netlify, Cloudflare Pages or another static website host. For a GitHub repository, put index.html, app.js, backend-config.js, products.json, the other HTML pages and the assets folder in the published root.

IMPORTANT — FRONTEND ONLY
-------------------------
This package intentionally contains no private backend code and no secret keys.

The catalogue can display its preview data from products.json. The secure owner login, shared product publishing, image/video uploads, real orders, Stripe checkout and newsletter storage require the separate Supabase backend to be deployed and configured.

To connect the frontend:
- Open backend-config.js.
- Set supabaseUrl to the URL of the Supabase project.
- Set supabaseAnonKey to the public anon / publishable key.
- Never put a Supabase service-role key, Stripe secret key, webhook secret or email-provider secret in this file.

The backend installation guide is in the GitHub repository:
https://github.com/luisito-yessss/Terre-Botanique/blob/main/SUPABASE-SETUP.md

The privacy, terms, and shipping pages are completion templates. The business owner must fill in and approve all legal and commercial details before accepting real customers.

All prices and perfume descriptions are intentionally left for the owner to confirm in the Atelier; this package does not invent them.
