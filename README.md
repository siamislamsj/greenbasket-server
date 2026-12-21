# GreenBasket | Server

This repository contains the API for GreenBasket, a multi-store grocery shopping app. It handles accounts, product and inventory data, checkout, and dashboard reporting.

## What makes it different

- **Multi-store checkout:** A single cart can create separate orders for each store. MongoDB transactions keep the related order and inventory updates together.
- **Server-side privacy:** If an admin turns off contact sharing for a store, the API leaves customer names and phone numbers out of that store manager's responses.
- **Verified purchase reviews:** Review eligibility is checked against the customer's order history.
- **Separate local and Vercel entry points:** The same API can run as a local Node.js server or handle requests on Vercel.

## Features

- JWT authentication and role-based permissions for customers, store managers, and admins
- Product catalog, inventory management, search, filtering, and pagination
- Cart, coupon validation, checkout, and order management
- Dashboard reports powered by MongoDB aggregation
- Stripe test payments, Google sign-in, Gemini assistance, and reset emails after provider configuration

## Built with

JavaScript, Node.js, Express, MongoDB Atlas.

**Developed by Siam**