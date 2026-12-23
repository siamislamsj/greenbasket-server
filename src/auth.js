import jwt from "jsonwebtoken";
import { config, cookieOptions } from "./config.js";
import { User, Store } from "./models.js";
import { assert } from "./utils.js";
export const publicUser = (user) => ({
  id: String(user._id),
  name: user.name,
  email: user.email,
  photo: user.photo,
  role: user.role,
  active: user.active,
});
export function issue(res, user) {
  const token = jwt.sign(
    {
      sub: String(user._id),
      v: user.tokenVersion || 0,
    },
    config.jwt,
    {
      algorithm: "HS256",
      expiresIn: "7d",
      issuer: "greenbasket",
    },
  );
  res.cookie("gb_session", token, {
    ...cookieOptions,
    maxAge: 7 * 86400000,
  });
}
export const auth = async (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  let decoded;
  try {
    decoded = jwt.verify(req.cookies.gb_session, config.jwt, {
      algorithms: ["HS256"],
      issuer: "greenbasket",
    });
  } catch {
    return res.status(401).json({
      message: "Please log in to continue.",
    });
  }
  const user = await User.findById(decoded.sub).select("+tokenVersion");
  assert(
    user && user.active && user.tokenVersion === decoded.v,
    401,
    "Session expired or account disabled.",
  );
  req.user = user;
  next();
};
export const roles =
  (...allowed) =>
  (req, res, next) => {
    assert(allowed.includes(req.user.role), 403, "You do not have permission.");
    next();
  };
export const managerStore = async (req, res, next) => {
  req.store = await Store.findOne({
    manager: req.user._id,
    active: true,
  });
  assert(req.store, 403, "Your assigned store is inactive or unavailable.");
  next();
};
