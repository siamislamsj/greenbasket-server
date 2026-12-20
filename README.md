# GreenBasket — Express API
Backend for the GreenBasket grocery marketplace. All dashboard metrics are calculated from MongoDB documents. Seeded products and accounts are demo data, not real merchant listings.

**Live API URL:** Pending deployment. Replace after successful production testing.
**Client URL:** Set CLIENT_URL in environment variables.

## Packages
Express, Mongoose, dotenv, bcryptjs, jsonwebtoken, cookie-parser, CORS, helmet, express-rate-limit, Zod, multer, google-auth-library, nodemailer, Stripe. Dev tests: Node test runner, Supertest, mongodb-memory-server.

## Local setup
1. Install Node.js 20+ and use a MongoDB Atlas database or local MongoDB **replica set** (transactions are required for stock reservations, orders, reviews, and coupons).
2. npm ci
3. Copy .env.example to .env. Set MONGODB_URI and generate a strong JWT_SECRET using node -e "console.log(require('crypto').randomBytes(48).toString('hex'))".
4. Choose unique strong SEED_ADMIN_PASSWORD, SEED_MANAGER_PASSWORD and SEED_CUSTOMER_PASSWORD. npm run seed creates the demo accounts/catalogue; it never resets existing passwords or existing product records.
5. npm run dev; GET http://localhost:5000/api/health should return status ok.
6. Set up the client following its README.

## Credentials / integrations
- Google: create an OAuth Web application client ID, set GOOGLE_CLIENT_ID on server and VITE_GOOGLE_CLIENT_ID on client. Configure frontend authorized origins. Google ID tokens are verified server-side.
- Gemini: set GEMINI_API_KEY (backend only), optionally GEMINI_MODEL. Catalog data is sent to Gemini; never put API keys on frontend.
- Stripe: use a **test mode** secret key initially. Set STRIPE_SECRET_KEY, PUBLIC_SERVER_URL, CLIENT_URL. Add the webhook /api/payment/webhook and signing secret STRIPE_WEBHOOK_SECRET. Subscribe to checkout.session.completed, checkout.session.expired, checkout.session.async_payment_succeeded, checkout.session.async_payment_failed. Success/cancel callback URLs are constructed by the server. Verify test payment, stock changes, cart clearing and signed callback before production. The requirement allows Stripe or SSLCommerz; this implementation uses Stripe.
- Password reset: set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, SMTP_FROM. Email delivery depends on the configured provider.
- Without credentials these third-party features report configuration errors, not simulated success. Cash on delivery works without payment keys once MongoDB is configured.

## API map
- /api/health (process) and /api/ready (MongoDB connection status)
- /api/auth/register, login, google, logout, me, profile, forgot-password, reset-password
- /api/categories, stores, products, products/:id, products/:id/reviews, media/:id
- /api/customer/cart, wishlist, checkout/quote, checkout, orders, orders/:id/receipt, orders/:id/cancel, payments/:id, products/:id/reviews
- /api/manager/store, upload, products, products/:id, orders, orders/:id/status
- /api/admin/users, users/:id, stores, stores/:id, categories, categories/:id, products, products/:id, orders, transactions, coupons, coupons/:id
- /api/analytics/admin, /manager, /customer
- /api/assistant
- /api/payment/success, /fail, /cancel, /webhook

## Security
JWT is signed, stored in an HttpOnly cookie and role/access status is rechecked on protected calls. Password hashes are not returned. Client origin checks, permitted CORS origins, rate limits, helmet, input validation, image byte checks, store ownership checks, server-side monetary calculations, signed Stripe webhooks and transactional inventory/coupon reservations are included. Manager store IDs and customer IDs come from validated server sessions, not client-supplied ownership fields. This is an educational project, not an independently security-audited production system. Add monitoring, reconciliation of failed payment/refund states, secret rotation and backups before actual merchant use.

## Tests
npm run test:unit — database-independent validation, checkout math and HTTP middleware checks.
npm run test:integration — MongoDB replica-set-backed registration, session/role, store isolation, catalog filtering, cart, coupon, COD, inventory, verified reviews and dashboard flow. Requires MongoDB binary startup (mongodb-memory-server); alternatively set TEST_MONGODB_URI to a test-only Atlas replica set, then run. The suite creates and removes a uniquely named test database; use an isolated test cluster/account. No live Stripe, Gemini, Google or email credentials are used by the tests.
npm test — all tests.

## Deployment
Push this backend repository separately. Deploy to Render or a similar Node host. Use npm ci --omit=dev and npm start. Set NODE_ENV=production, MONGODB_URI, strong JWT_SECRET, CLIENT_URL and PUBLIC_SERVER_URL. Set credential-related variables through the host's dashboard. Use COOKIE_SAME_SITE=lax with a first-party frontend proxy; if direct cross-site requests are necessary, use COOKIE_SAME_SITE=none and HTTPS. Test login reload, authorization, CORS, order placement, Stripe callbacks and the health endpoint on the actual hosted service.

Do not commit .env, credentials, database connection strings or secrets.

For a branded deployment, APP_NAME names the API, demo accounts and payment description. DELIVERY_FEE_BDT sets the fee per store and defaults to 60. Real orders must never be written to the disposable demo database.
