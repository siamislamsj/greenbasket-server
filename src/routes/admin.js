import { Router } from "express";
import { z } from "zod";
import { auth, roles } from "../auth.js";
import {
  User,
  Store,
  Category,
  Product,
  Order,
  Payment,
  Coupon,
} from "../models.js";
import { assert, id, transaction } from "../utils.js";
const r = Router();
r.use(auth, roles("admin"));
r.get("/users", async (req, res) =>
  res.json(
    await User.find(
      req.query.role === "manager"
        ? { role: "manager" }
        : { role: { $ne: "admin" } },
    )
      .select("name email photo role active createdAt")
      .sort("-createdAt"),
  ),
);
r.patch("/users/:id", async (req, res) => {
  const { active } = z.object({ active: z.boolean() }).parse(req.body);
  const u = await transaction(async (s) => {
    const u = await User.findOneAndUpdate(
      { _id: id(req.params.id), role: { $ne: "admin" } },
      { $set: { active }, $inc: { tokenVersion: 1 } },
      { new: true, session: s },
    );
    assert(u, 404, "User not found.");
    if (u.role === "manager")
      await Store.updateOne(
        { manager: u._id },
        { $set: { active } },
        { session: s },
      );
    return u;
  });
  res.json(u);
});
r.get("/stores", async (req, res) =>
  res.json(await Store.find().populate("manager", "name email active")),
);
r.patch("/stores/:id", async (req, res) => {
  const v = z
    .object({ name: z.string().trim().min(2).max(100), active: z.boolean() })
    .parse(req.body);
  const st = await Store.findById(id(req.params.id)).populate(
    "manager",
    "active",
  );
  assert(st, 404, "Store not found.");
  assert(!v.active || st.manager.active, 400, "Activate the manager first.");
  Object.assign(st, v);
  await st.save();
  res.json(st);
});
r.get("/products", async (req, res) =>
  res.json(
    await Product.find({ active: true })
      .populate("store category", "name")
      .sort("-createdAt")
      .limit(500),
  ),
);
r.delete("/products/:id", async (req, res) => {
  assert(
    await Product.findByIdAndUpdate(id(req.params.id), { active: false }),
    404,
    "Product not found.",
  );
  res.json({ message: "Product archived." });
});
const category = z.object({
  name: z.string().trim().min(2).max(60),
  image: z.string().max(1000).default(""),
});
r.post("/categories", async (req, res) =>
  res.status(201).json(await Category.create(category.parse(req.body))),
);
r.patch("/categories/:id", async (req, res) => {
  const c = await Category.findByIdAndUpdate(
    id(req.params.id),
    category.parse(req.body),
    { new: true },
  );
  assert(c, 404, "Category not found.");
  res.json(c);
});
r.delete("/categories/:id", async (req, res) => {
  assert(
    !(await Product.exists({ category: id(req.params.id) })),
    409,
    "This category contains products.",
  );
  assert(
    await Category.findByIdAndDelete(req.params.id),
    404,
    "Category not found.",
  );
  res.json({ message: "Category removed." });
});
r.get("/orders", async (req, res) =>
  res.json(
    await Order.find()
      .populate("customer", "name email")
      .sort("-createdAt")
      .limit(500),
  ),
);
r.get("/transactions", async (req, res) => {
  const status = z
    .enum(["Unpaid", "Paid", "Failed", "Cancelled", "Refunded"])
    .optional()
    .parse(req.query.status);
  res.json(
    await Payment.find(status ? { status } : {})
      .populate("customer", "name email")
      .populate("orders", "number total paymentStatus")
      .sort("-createdAt")
      .limit(500),
  );
});
const coupon = z.object({
  code: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z0-9_-]{3,24}$/),
  percent: z.coerce.number().int().min(1).max(90),
  expiresAt: z.coerce.date(),
  limit: z.coerce.number().int().min(1).max(100000),
  active: z.boolean().default(true),
});
r.get("/coupons", async (req, res) =>
  res.json(await Coupon.find().sort("-createdAt")),
);
r.post("/coupons", async (req, res) => {
  const v = coupon.parse(req.body);
  assert(v.expiresAt > new Date(), 400, "Expiry must be in the future.");
  res.status(201).json(await Coupon.create(v));
});
r.patch("/coupons/:id", async (req, res) => {
  const v = coupon.parse(req.body);
  const c = await Coupon.findById(id(req.params.id));
  assert(c, 404, "Coupon not found.");
  assert(v.limit >= c.used, 400, "Limit must not be below current usage.");
  Object.assign(c, v);
  await c.save();
  res.json(c);
});
export default r;
