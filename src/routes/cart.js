import { Router } from "express";
import { z } from "zod";
import { Cart, Product, Store, Wishlist } from "../models.js";
import { auth, roles } from "../auth.js";
import { assert, id } from "../utils.js";
const r = Router();
r.use(auth, roles("customer"));
const withProduct = (q) =>
  q.populate({
    path: "product",
    populate: [
      { path: "store", select: "name active" },
      { path: "category", select: "name" },
    ],
  });
r.get("/cart", async (req, res) =>
  res.json(
    await withProduct(Cart.find({ user: req.user._id })).sort("-createdAt"),
  ),
);
r.post("/cart", async (req, res) => {
  const v = z
    .object({
      productId: z.string(),
      quantity: z.coerce.number().int().min(1).max(99).default(1),
    })
    .parse(req.body);
  const p = await Product.findOne({ _id: id(v.productId), active: true });
  assert(
    p && (await Store.exists({ _id: p.store, active: true })),
    404,
    "Product unavailable.",
  );
  const existing = await Cart.findOne({ user: req.user._id, product: p._id });
  const total = (existing?.quantity || 0) + v.quantity;
  assert(total <= Math.min(99, p.stock), 400, "Not enough stock.");
  const result = await Cart.findOneAndUpdate(
    { user: req.user._id, product: p._id },
    { $set: { quantity: total } },
    { upsert: true, new: true },
  );
  res.json(result);
});
r.patch("/cart/:id", async (req, res) => {
  const { quantity } = z
    .object({ quantity: z.coerce.number().int().min(1).max(99) })
    .parse(req.body);
  const c = await Cart.findOne({
    _id: id(req.params.id),
    user: req.user._id,
  }).populate("product");
  assert(c, 404, "Cart item not found.");
  assert(
    c.product?.active && quantity <= c.product.stock,
    400,
    "Not enough stock.",
  );
  c.quantity = quantity;
  await c.save();
  res.json(c);
});
r.delete("/cart/:id", async (req, res) => {
  assert(
    await Cart.findOneAndDelete({ _id: id(req.params.id), user: req.user._id }),
    404,
    "Cart item not found.",
  );
  res.json({ message: "Removed from cart." });
});
r.get("/wishlist", async (req, res) =>
  res.json(
    await withProduct(Wishlist.find({ user: req.user._id })).sort("-createdAt"),
  ),
);
r.post("/wishlist/:id", async (req, res) => {
  assert(
    await Product.exists({ _id: id(req.params.id), active: true }),
    404,
    "Product unavailable.",
  );
  const row = await Wishlist.findOneAndUpdate(
    { user: req.user._id, product: req.params.id },
    { $setOnInsert: { user: req.user._id, product: req.params.id } },
    { upsert: true, new: true },
  );
  res.json(row);
});
r.delete("/wishlist/:id", async (req, res) => {
  await Wishlist.deleteOne({ user: req.user._id, product: id(req.params.id) });
  res.json({ message: "Removed from wishlist." });
});
export default r;
