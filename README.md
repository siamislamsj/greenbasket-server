# GreenBasket | Server

This repository contains the API for GreenBasket, a multi-store grocery shopping app. It handles accounts, product and inventory data, checkout, and dashboard reporting.

## What makes it different

- **Multi-store checkout:** Customers can shop across multiple stores in one cart. Checkout creates a separate order for each store, and MongoDB transactions keep order and inventory updates together.
- **Server-side privacy:** Admins control whether store managers can see customer names and phone numbers. When access is off, the API leaves those details out of the manager's response.
- **Verified purchase reviews:** Customers can review only products from orders that have been delivered.
- **Separate local and Vercel entry points:** The same API runs as a local Node.js server and as an Express app on Vercel.

## Features

- JWT authentication and role-based permissions for customers, store managers, and admins
- Product catalog, inventory management, search, filtering, and pagination
- Cart, coupon validation, checkout, and order management
- Dashboard reports powered by MongoDB aggregation
- Google sign-in, Gemini grocery assistance, Stripe test payments, and password-reset emails

## Live Demo

- [GreenBasket website](https://greenbasket-client-rho.vercel.app/)
- [Backend API readiness](https://greenbasket-server-nu.vercel.app/api/ready)

## Built with

JavaScript, Node.js, Express, MongoDB Atlas, and Mongoose.

## npm Packages Used

- **API and configuration:** `express`, `cors`, `cookie-parser`, `dotenv`
- **Database and validation:** `mongoose`, `zod`
- **Authentication and security:** `bcryptjs`, `jsonwebtoken`, `google-auth-library`, `helmet`, `express-rate-limit`
- **Uploads, email, and payments:** `multer`, `nodemailer`, `stripe`

**Developed by Siam**