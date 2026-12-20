import express from "express";
import mongoose from "mongoose";
import cors from "cors";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import { rateLimit } from "express-rate-limit";
import { config } from "./config.js";
import { errorHandler } from "./utils.js";
import authRoutes from "./routes/auth.js";
import catalog, { managerCatalog } from "./routes/catalog.js";
import admin from "./routes/admin.js";
import cart from "./routes/cart.js";
import orders, { managerOrders, callbacks } from "./routes/orders.js";
import analytics from "./routes/analytics.js";
import reviews from "./routes/reviews.js";
import assistant from "./routes/assistant.js";
import { stripeWebhook } from "./services/stripe.js";
export const app = express();
app.disable("x-powered-by");
if (config.prod) {
  app.set("trust proxy", 1);
}
const origins = new Set([
  config.client,
  config.server,
  ...(!config.prod ? ["http://localhost:5173", "http://127.0.0.1:5173"] : []),
]);
app.use(
  helmet({
    crossOriginResourcePolicy: {
      policy: "cross-origin",
    },
  }),
);
app.use(
  cors({
    credentials: true,
    origin: (origin, callback) =>
      callback(null, !origin || origins.has(origin)),
  }),
);
app.post(
  "/api/payment/webhook",
  express.raw({
    type: "application/json",
  }),
  stripeWebhook,
);
app.use(
  express.json({
    limit: "250kb",
  }),
  cookieParser(),
);
app.use((req, res, next) => {
  const origin = req.get("origin");
  if (
    !["GET", "HEAD", "OPTIONS"].includes(req.method) &&
    ((origin && !origins.has(origin)) ||
      (req.get("sec-fetch-site") === "cross-site" && !origin))
  ) {
    return res.status(403).json({
      message: "Request origin rejected.",
    });
  }
  next();
});
app.use(
  "/api",
  rateLimit({
    windowMs: 60000,
    limit: 250,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
);
app.get("/api/health", (req, res) =>
  res.json({
    status: "ok",
    name: config.brandName,
  }),
);
app.get("/api/ready", (req, res) => {
  const ready = mongoose.connection.readyState === 1;
  res.set("Cache-Control", "no-store");
  res
    .status(ready ? 200 : 503)
    .json({ status: ready ? "ready" : "unavailable" });
});
app.use(
  "/api/auth",
  rateLimit({
    windowMs: 60000,
    limit: 40,
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
  authRoutes,
);
app.use("/api", catalog);
app.use("/api/manager", managerCatalog, managerOrders);
app.use("/api/admin", admin);
app.use("/api/customer", cart, orders, reviews);
app.use("/api/analytics", analytics);
app.use("/api/payment", callbacks);
app.use(
  "/api/assistant",
  rateLimit({
    windowMs: 60000,
    limit: 8,
    message: {
      message: "Too many assistant requests; try again shortly.",
    },
    standardHeaders: "draft-7",
    legacyHeaders: false,
  }),
);
app.use("/api", assistant);
app.use((req, res) =>
  res.status(404).json({
    message: "API endpoint not found.",
  }),
);
app.use(errorHandler);
