import { Router } from "express";
import { z } from "zod";
import { Cart, Product, Store, Wishlist } from "../models.js";
import { auth, roles } from "../auth.js";
import { assert, id } from "../utils.js";
const router = Router();
router.use(auth, roles("customer"));
const withProduct = (query) =>
  query.populate({
    path: "product",
    populate: [
      {
        path: "store",
        select: "name active",
      },
      {
        path: "category",
        select: "name",
      },
    ],
  });
router.get("/cart", async (req, res) =>
  res.json(
    await withProduct(
      Cart.find({
        user: req.user._id,
      }),
    ).sort("-createdAt"),
  ),
);
router.post("/cart", async (req, res) => {
  const cartData = z
    .object({
      productId: z.string(),
      quantity: z.coerce.number().int().min(1).max(99).default(1),
    })
    .parse(req.body);
  const product = await Product.findOne({
    _id: id(cartData.productId),
    active: true,
  });
  assert(
    product &&
      (await Store.exists({
        _id: product.store,
        active: true,
      })),
    404,
    "Product unavailable.",
  );
  const existing = await Cart.findOne({
    user: req.user._id,
    product: product._id,
  });
  const total = (existing?.quantity || 0) + cartData.quantity;
  assert(total <= Math.min(99, product.stock), 400, "Not enough stock.");
  const result = await Cart.findOneAndUpdate(
    {
      user: req.user._id,
      product: product._id,
    },
    {
      $set: {
        quantity: total,
      },
    },
    {
      upsert: true,
      new: true,
    },
  );
  res.json(result);
});
router.patch("/cart/:id", async (req, res) => {
  const { quantity } = z
    .object({
      quantity: z.coerce.number().int().min(1).max(99),
    })
    .parse(req.body);
  const cartItem = await Cart.findOne({
    _id: id(req.params.id),
    user: req.user._id,
  }).populate("product");
  assert(cartItem, 404, "Cart item not found.");
  assert(
    cartItem.product?.active && quantity <= cartItem.product.stock,
    400,
    "Not enough stock.",
  );
  cartItem.quantity = quantity;
  await cartItem.save();
  res.json(cartItem);
});
router.delete("/cart/:id", async (req, res) => {
  assert(
    await Cart.findOneAndDelete({
      _id: id(req.params.id),
      user: req.user._id,
    }),
    404,
    "Cart item not found.",
  );
  res.json({
    message: "Removed from cart.",
  });
});
router.get("/wishlist", async (req, res) =>
  res.json(
    await withProduct(
      Wishlist.find({
        user: req.user._id,
      }),
    ).sort("-createdAt"),
  ),
);
router.post("/wishlist/:id", async (req, res) => {
  assert(
    await Product.exists({
      _id: id(req.params.id),
      active: true,
    }),
    404,
    "Product unavailable.",
  );
  const row = await Wishlist.findOneAndUpdate(
    {
      user: req.user._id,
      product: req.params.id,
    },
    {
      $setOnInsert: {
        user: req.user._id,
        product: req.params.id,
      },
    },
    {
      upsert: true,
      new: true,
    },
  );
  res.json(row);
});
router.delete("/wishlist/:id", async (req, res) => {
  await Wishlist.deleteOne({
    user: req.user._id,
    product: id(req.params.id),
  });
  res.json({
    message: "Removed from wishlist.",
  });
});
export default router;
