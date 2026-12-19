import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import nodemailer from "nodemailer";
import { z } from "zod";
import { User, Store } from "../models.js";
import { auth, issue, publicUser } from "../auth.js";
import { assert, transaction } from "../utils.js";
import { config, cookieOptions } from "../config.js";
const r = Router(),
  email = z
    .string()
    .email()
    .max(180)
    .transform((v) => v.toLowerCase()),
  pass = z
    .string()
    .min(6, "Password needs at least 6 characters.")
    .max(72)
    .regex(/[A-Z]/, "Add an uppercase letter.")
    .regex(/[a-z]/, "Add a lowercase letter.");
const name = z.string().trim().min(2).max(80),
  photo = z
    .union([
      z.literal(""),
      z
        .string()
        .url()
        .max(1000)
        .refine((v) => /^https?:\/\//i.test(v)),
    ])
    .default("");
const role = z.enum(["customer", "manager"]).default("customer");
const register = z.object({
  name,
  email,
  password: pass,
  photo,
  role,
  storeName: name.optional(),
});
async function createAccount(data, session) {
  const [u] = await User.create([data], { session });
  if (u.role === "manager")
    await Store.create(
      [{ name: data.storeName || data.name + "'s Grocery", manager: u._id }],
      { session },
    );
  return u;
}
r.post("/register", async (req, res) => {
  const v = register.parse(req.body);
  const password = await bcrypt.hash(v.password, 12);
  await transaction((s) => createAccount({ ...v, password }, s));
  res.status(201).json({ message: "Account created. Please log in." });
});
r.post("/login", async (req, res) => {
  const v = z
    .object({ email, password: z.string().min(1).max(72) })
    .parse(req.body);
  const u = await User.findOne({ email: v.email }).select(
    "+password +tokenVersion",
  );
  assert(
    u && u.password && (await bcrypt.compare(v.password, u.password)),
    401,
    "Incorrect email or password.",
  );
  assert(u.active, 403, "Your account is deactivated.");
  issue(res, u);
  res.json(publicUser(u));
});
r.post("/google", async (req, res) => {
  const v = z
    .object({
      credential: z.string().min(10),
      role,
      storeName: name.optional(),
    })
    .parse(req.body);
  assert(
    process.env.GOOGLE_CLIENT_ID,
    503,
    "Google login has not been configured.",
  );
  let payload;
  try {
    payload = (
      await new OAuth2Client(process.env.GOOGLE_CLIENT_ID).verifyIdToken({
        idToken: v.credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      })
    ).getPayload();
  } catch {
    assert(false, 401, "Google credential could not be verified.");
  }
  assert(payload?.email_verified, 401, "Google email must be verified.");
  let u = await User.findOne({ email: payload.email.toLowerCase() }).select(
    "+googleId +tokenVersion",
  );
  if (u)
    assert(
      u.googleId === payload.sub,
      409,
      "This email is already registered. Sign in with your original method.",
    );
  else
    u = await transaction((s) =>
      createAccount(
        {
          name: payload.name || payload.email.split("@")[0],
          email: payload.email.toLowerCase(),
          photo: payload.picture || "",
          googleId: payload.sub,
          role: v.role,
          storeName: v.storeName,
        },
        s,
      ),
    );
  assert(u.active, 403, "Your account is deactivated.");
  issue(res, u);
  res.json(publicUser(u));
});
r.get("/me", auth, (req, res) => res.json(publicUser(req.user)));
r.post("/logout", (req, res) => {
  res.clearCookie("gb_session", cookieOptions);
  res.json({ message: "Signed out." });
});
r.patch("/profile", auth, async (req, res) => {
  const v = z.object({ name, photo }).parse(req.body);
  const u = await User.findByIdAndUpdate(
    req.user._id,
    { $set: v },
    { new: true, runValidators: true },
  );
  res.json(publicUser(u));
});
r.post("/forgot-password", async (req, res) => {
  const { email: address } = z.object({ email }).parse(req.body);
  assert(
    process.env.SMTP_HOST && process.env.SMTP_FROM,
    503,
    "Password reset email is not configured.",
  );
  const u = await User.findOne({ email: address }).select("+password");
  if (u?.password && u.active) {
    const raw = crypto.randomBytes(32).toString("hex");
    u.resetHash = crypto.createHash("sha256").update(raw).digest("hex");
    u.resetExpires = new Date(Date.now() + 30 * 60000);
    await u.save();
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: address,
      subject: "Reset your GreenBasket password",
      text:
        "Reset your password within 30 minutes: " +
        config.client +
        "/reset-password?token=" +
        raw,
    });
  }
  res.json({ message: "If the account exists, a reset email has been sent." });
});
r.post("/reset-password", async (req, res) => {
  const v = z
    .object({ token: z.string().regex(/^[a-f0-9]{64}$/), password: pass })
    .parse(req.body);
  const hash = crypto.createHash("sha256").update(v.token).digest("hex");
  const u = await User.findOneAndUpdate(
    { resetHash: hash, resetExpires: { $gt: new Date() }, active: true },
    {
      $set: { password: await bcrypt.hash(v.password, 12) },
      $unset: { resetHash: 1, resetExpires: 1 },
      $inc: { tokenVersion: 1 },
    },
  );
  assert(u, 400, "Reset link expired or invalid.");
  res.json({ message: "Password successfully reset." });
});
export default r;
