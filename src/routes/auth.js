import { Router } from "express";
import bcrypt from "bcryptjs";
import crypto from "node:crypto";
import { OAuth2Client } from "google-auth-library";
import nodemailer from "nodemailer";
import { z } from "zod";
import { User, Store, Media } from "../models.js";
import { auth, issue, publicUser } from "../auth.js";
import { assert, transaction } from "../utils.js";
import { config, cookieOptions } from "../config.js";
import { upload, imageType } from "./catalog.js";
const router = Router();
const email = z
  .string()
  .email()
  .max(180)
  .transform((emailAddress) => emailAddress.toLowerCase());
const pass = z
  .string()
  .min(6, "Password needs at least 6 characters.")
  .max(72)
  .regex(/[A-Z]/, "Add an uppercase letter.")
  .regex(/[a-z]/, "Add a lowercase letter.");
const name = z.string().trim().min(2).max(80);
const photo = z
  .union([
    z.literal(""),
    z
      .string()
      .url()
      .max(1000)
      .refine((photoUrl) => /^https?:\/\//i.test(photoUrl)),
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
  const [account] = await User.create([data], {
    session,
  });
  if (account.role === "manager") {
    await Store.create(
      [
        {
          name: data.storeName || data.name + "'s Grocery",
          manager: account._id,
        },
      ],
      {
        session,
      },
    );
  }
  return account;
}
router.post("/register", upload.single("image"), async (req, res) => {
  const formData = register.parse(req.body);
  const password = await bcrypt.hash(formData.password, 12);
  const buffer = req.file?.buffer;
  const contentType = buffer ? imageType(buffer) : null;
  await transaction(async (session) => {
    const account = await createAccount({ ...formData, password }, session);
    if (buffer) {
      const [media] = await Media.create([{ data: buffer, contentType, owner: account._id }], { session });
      account.photo = "/api/media/" + media._id;
      await account.save({ session });
    }
  });
  res.status(201).json({
    message: "Account created. Please log in.",
  });
});
router.post("/login", async (req, res) => {
  const formData = z
    .object({
      email,
      password: z.string().min(1).max(72),
    })
    .parse(req.body);
  const account = await User.findOne({
    email: formData.email,
  }).select("+password +tokenVersion");
  assert(
    account &&
      account.password &&
      (await bcrypt.compare(formData.password, account.password)),
    401,
    "Incorrect email or password.",
  );
  assert(account.active, 403, "Your account is deactivated.");
  issue(res, account);
  res.json(publicUser(account));
});
router.post("/google", async (req, res) => {
  const formData = z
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
        idToken: formData.credential,
        audience: process.env.GOOGLE_CLIENT_ID,
      })
    ).getPayload();
  } catch {
    assert(false, 401, "Google credential could not be verified.");
  }
  assert(payload?.email_verified, 401, "Google email must be verified.");
  let account = await User.findOne({
    email: payload.email.toLowerCase(),
  }).select("+googleId +tokenVersion");
  if (account) {
    assert(
      account.googleId === payload.sub,
      409,
      "This email is already registered. Sign in with your original method.",
    );
  } else {
    account = await transaction((session) =>
      createAccount(
        {
          name: payload.name || payload.email.split("@")[0],
          email: payload.email.toLowerCase(),
          photo: payload.picture || "",
          googleId: payload.sub,
          role: formData.role,
          storeName: formData.storeName,
        },
        session,
      ),
    );
  }
  assert(account.active, 403, "Your account is deactivated.");
  issue(res, account);
  res.json(publicUser(account));
});
router.get("/me", auth, (req, res) => res.json(publicUser(req.user)));
router.post("/logout", (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.clearCookie("gb_session", cookieOptions);
  res.json({
    message: "Signed out.",
  });
});
router.patch("/profile", auth, async (req, res) => {
  const formData = z
    .object({
      name,
      photo: z.union([photo, z.string().regex(/^\/api\/media\/[a-f0-9]{24}$/)]),
    })
    .parse(req.body);
  const account = await User.findByIdAndUpdate(
    req.user._id,
    {
      $set: formData,
    },
    {
      new: true,
      runValidators: true,
    },
  );
  res.json(publicUser(account));
});
router.post("/forgot-password", async (req, res) => {
  const { email: address } = z
    .object({
      email,
    })
    .parse(req.body);
  assert(
    process.env.SMTP_HOST && process.env.SMTP_FROM,
    503,
    "Password reset email is not configured.",
  );
  const account = await User.findOne({
    email: address,
  }).select("+password");
  if (account?.password && account.active) {
    const resetToken = crypto.randomBytes(32).toString("hex");
    account.resetHash = crypto
      .createHash("sha256")
      .update(resetToken)
      .digest("hex");
    account.resetExpires = new Date(Date.now() + 30 * 60000);
    await account.save();
    const transport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT || 587),
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER
        ? {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS,
          }
        : undefined,
    });
    await transport.sendMail({
      from: process.env.SMTP_FROM,
      to: address,
      subject: "Reset your " + config.brandName + " password",
      text:
        "Reset your password within 30 minutes: " +
        config.client +
        "/reset-password?token=" +
        resetToken,
    });
  }
  res.json({
    message: "If the account exists, a reset email has been sent.",
  });
});
router.post("/reset-password", async (req, res) => {
  const formData = z
    .object({
      token: z.string().regex(/^[a-f0-9]{64}$/),
      password: pass,
    })
    .parse(req.body);
  const hash = crypto.createHash("sha256").update(formData.token).digest("hex");
  const account = await User.findOneAndUpdate(
    {
      resetHash: hash,
      resetExpires: {
        $gt: new Date(),
      },
      active: true,
    },
    {
      $set: {
        password: await bcrypt.hash(formData.password, 12),
      },
      $unset: {
        resetHash: 1,
        resetExpires: 1,
      },
      $inc: {
        tokenVersion: 1,
      },
    },
  );
  assert(account, 400, "Reset link expired or invalid.");
  res.json({
    message: "Password successfully reset.",
  });
});
export default router;
