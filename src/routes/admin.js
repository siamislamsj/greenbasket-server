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
import { productInput } from "./catalog.js";
import { changeOrderStatus, orderUpdateInput } from "./orders.js";
const router = Router();
router.use(auth, roles("admin"));
router.get("/users", async (req, res) =>
  res.json(
    await User.find(
      req.query.role === "manager"
        ? {
            role: "manager",
          }
        : {
            role: {
              $ne: "admin",
            },
          },
    )
      .select("name email photo role active canViewCustomerContact createdAt")
      .sort("-createdAt"),
  ),
);
router.patch("/users/:id", async (req, res) => {
  const { active } = z
    .object({
      active: z.boolean(),
    })
    .parse(req.body);
  const updatedAccount = await transaction(async (session) => {
    const account = await User.findOneAndUpdate(
      {
        _id: id(req.params.id),
        role: {
          $ne: "admin",
        },
      },
      {
        $set: {
          active,
        },
        $inc: {
          tokenVersion: 1,
        },
      },
      {
        new: true,
        session,
      },
    );
    assert(account, 404, "User not found.");
    if (account.role === "manager") {
      await Store.updateOne(
        {
          manager: account._id,
        },
        {
          $set: {
            active,
          },
        },
        {
          session,
        },
      );
    }
    return account;
  });
  res.json(updatedAccount);
});
router.patch("/managers/:id/contact-access", async (req, res) => {
  const { canViewCustomerContact } = z
    .object({
      canViewCustomerContact: z.boolean(),
    })
    .parse(req.body);
  const account = await User.findOneAndUpdate(
    { _id: id(req.params.id), role: "manager" },
    { $set: { canViewCustomerContact } },
    { new: true },
  ).select("canViewCustomerContact");
  assert(account, 404, "Store manager not found.");
  res.set("Cache-Control", "private, no-store");
  res.json(account);
});
router.get("/stores", async (req, res) =>
  res.json(await Store.find().populate("manager", "name email active")),
);
router.patch("/stores/:id", async (req, res) => {
  const formData = z
    .object({
      name: z.string().trim().min(2).max(100),
      active: z.boolean(),
    })
    .parse(req.body);
  const store = await Store.findById(id(req.params.id)).populate(
    "manager",
    "active",
  );
  assert(store, 404, "Store not found.");
  assert(
    !formData.active || store.manager.active,
    400,
    "Activate the manager first.",
  );
  Object.assign(store, formData);
  await store.save();
  res.json(store);
});
router.get("/products", async (req, res) =>
  res.json(
    await Product.find({
      active: true,
    })
      .populate("store category", "name")
      .sort("-createdAt")
      .limit(500),
  ),
);
async function adminProductData(body) {
  const data = productInput.parse(body);
  const store = id(body.store);
  assert(await Store.exists({ _id: store, active: true }), 400, "Choose an active store.");
  assert(await Category.exists({ _id: data.category }), 400, "Category not found.");
  return { ...data, store };
}
router.post("/products", async (req, res) => {
  const data = await adminProductData(req.body);
  res.status(201).json(await Product.create(data));
});
router.patch("/products/:id", async (req, res) => {
  const data = await adminProductData(req.body);
  const product = await Product.findOneAndUpdate(
    { _id: id(req.params.id), active: true },
    { $set: data },
    { new: true, runValidators: true },
  );
  assert(product, 404, "Product not found.");
  res.json(product);
});
router.delete("/products/:id", async (req, res) => {
  assert(
    await Product.findByIdAndUpdate(id(req.params.id), {
      active: false,
    }),
    404,
    "Product not found.",
  );
  res.json({
    message: "Product archived.",
  });
});
const category = z.object({
  name: z.string().trim().min(2).max(60),
  image: z.string().max(1500).refine((value) => !value || /^https:\/\//.test(value) || /^\/api\/media\/[a-f0-9]{24}$/.test(value) || /^\/images\/[a-z0-9-]+\.jpg$/.test(value), "Choose an uploaded image or HTTPS image URL").default(""),
});
router.post("/categories", async (req, res) =>
  res.status(201).json(await Category.create(category.parse(req.body))),
);
router.patch("/categories/:id", async (req, res) => {
  const categoryValue = await Category.findByIdAndUpdate(
    id(req.params.id),
    category.parse(req.body),
    {
      new: true,
    },
  );
  assert(categoryValue, 404, "Category not found.");
  res.json(categoryValue);
});
router.delete("/categories/:id", async (req, res) => {
  assert(
    !(await Product.exists({
      category: id(req.params.id),
    })),
    409,
    "This category contains products.",
  );
  assert(
    await Category.findByIdAndDelete(req.params.id),
    404,
    "Category not found.",
  );
  res.json({
    message: "Category removed.",
  });
});
router.get("/orders", async (req, res) => {
  res.set("Cache-Control", "private, no-store");
  res.json(
    await Order.find()
      .populate("customer", "name email")
      .sort("-createdAt")
      .limit(500),
  );
});
router.patch("/orders/:id/status", async (req, res) => {
  const { status, note } = orderUpdateInput().parse(req.body);
  const updated = await changeOrderStatus(req.params.id, status, undefined, note, "admin");
  res.json(updated);
});
router.get("/transactions", async (req, res) => {
  const status = z
    .enum(["Unpaid", "Paid", "Failed", "Cancelled", "Refunded"])
    .optional()
    .parse(req.query.status);
  res.json(
    await Payment.find(
      status
        ? {
            status,
          }
        : {},
    )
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
router.get("/coupons", async (req, res) =>
  res.json(await Coupon.find().sort("-createdAt")),
);
router.post("/coupons", async (req, res) => {
  const formData = coupon.parse(req.body);
  assert(formData.expiresAt > new Date(), 400, "Expiry must be in the future.");
  res.status(201).json(await Coupon.create(formData));
});
router.patch("/coupons/:id", async (req, res) => {
  const formData = coupon.parse(req.body);
  const couponValue = await Coupon.findById(id(req.params.id));
  assert(couponValue, 404, "Coupon not found.");
  assert(
    formData.limit >= couponValue.used,
    400,
    "Limit must not be below current usage.",
  );
  Object.assign(couponValue, formData);
  await couponValue.save();
  res.json(couponValue);
});
export default router;
