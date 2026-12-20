import { Router } from "express";
import { z } from "zod";
import { Order, Review, Product } from "../models.js";
import { auth, roles } from "../auth.js";
import { assert, oid, transaction } from "../utils.js";
const router = Router();
router.use(auth, roles("customer"));
router.post("/products/:id/reviews", async (req, res) => {
  const product = oid(req.params.id);
  const reviewData = z
    .object({
      rating: z.coerce.number().int().min(1).max(5),
      comment: z.string().trim().min(3).max(1000),
    })
    .parse(req.body);
  assert(
    await Order.exists({
      customer: req.user._id,
      status: "Delivered",
      paymentStatus: "Paid",
      "items.product": product,
    }),
    403,
    "Only customers who have received this product can review it.",
  );
  const result = await transaction(async (session) => {
    const review = await Review.findOneAndUpdate(
      {
        user: req.user._id,
        product,
      },
      {
        $set: reviewData,
      },
      {
        upsert: true,
        new: true,
        session,
      },
    );
    const [stats] = await Review.aggregate([
      {
        $match: {
          product,
        },
      },
      {
        $group: {
          _id: null,
          rating: {
            $avg: "$rating",
          },
          count: {
            $sum: 1,
          },
        },
      },
    ]).session(session);
    await Product.updateOne(
      {
        _id: product,
      },
      {
        $set: {
          rating: stats.rating,
          reviewCount: stats.count,
        },
      },
      {
        session,
      },
    );
    return review;
  });
  res.status(201).json(result);
});
export default router;
