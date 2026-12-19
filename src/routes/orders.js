import { Router } from "express";
import { z } from "zod";
import { auth, roles, managerStore } from "../auth.js";
import { Order, Payment, Product, Coupon } from "../models.js";
import { assert, id, transaction } from "../utils.js";
import { config } from "../config.js";
import { quote, createBatch, releaseBatch } from "../services/checkout.js";
import {
  stripeClient,
  startStripe,
  settle,
  cancelStripe,
} from "../services/stripe.js";
const r = Router();
r.use(auth, roles("customer"));
const code = z.string().trim().max(24).optional(),
  delivery = z.object({
    name: z.string().trim().min(2).max(100),
    phone: z
      .string()
      .trim()
      .regex(/^[+\d\s-]{7,20}$/, "Enter a valid contact number."),
    address: z.string().trim().min(8).max(500),
  });
r.post("/checkout/quote", async (req, res) =>
  res.json(await quote(req.user._id, code.parse(req.body.coupon))),
);
r.post("/checkout", async (req, res) => {
  const v = z
    .object({ delivery, method: z.enum(["COD", "Stripe"]), coupon: code })
    .parse(req.body);
  if (v.method === "Stripe") stripeClient();
  const batch = await createBatch(req.user._id, v.delivery, v.method, v.coupon);
  if (v.method === "COD")
    return res
      .status(201)
      .json({ batch: batch._id, message: "Order placed successfully." });
  try {
    const url = await startStripe(batch);
    res.status(201).json({ batch: batch._id, url });
  } catch (e) {
    await releaseBatch(batch._id, "Failed");
    throw e;
  }
});
r.get("/orders", async (req, res) =>
  res.json(await Order.find({ customer: req.user._id }).sort("-createdAt")),
);
r.get("/payments/:id", async (req, res) => {
  const p = await Payment.findOne({
    _id: id(req.params.id),
    customer: req.user._id,
  }).populate("orders", "number status paymentStatus");
  assert(p, 404, "Payment not found.");
  res.json(p);
});
const steps = {
  Pending: ["Confirmed", "Processing", "Cancelled"],
  Confirmed: ["Processing", "Cancelled"],
  Processing: ["Ready for Delivery", "Cancelled"],
  "Ready for Delivery": ["Out for Delivery"],
  "Out for Delivery": ["Delivered"],
};
async function cancelOrder(o) {
  assert(
    ["Pending", "Confirmed", "Processing"].includes(o.status),
    409,
    "Order can no longer be cancelled.",
  );
  const p = await Payment.findById(o.batch);
  if (o.method === "Stripe" && p.status === "Unpaid") {
    assert(
      p.stripeSession,
      409,
      "Payment initialization pending. Please retry.",
    );
    await cancelStripe(p.stripeSession);
    const newer = await Order.findById(o._id);
    assert(
      newer.status === "Cancelled",
      409,
      "Payment completed; retry cancellation.",
    );
    return newer;
  }
  let refundId;
  if (o.method === "Stripe" && o.paymentStatus === "Paid") {
    assert(p.paymentIntent, 409, "Payment reference missing. Contact support.");
    // Lock fulfillment during refund; idempotency allows safe retries.
    const locked = await Order.findOneAndUpdate(
      { _id: o._id, status: { $in: ["Pending", "Confirmed", "Processing"] } },
      { $set: { cancelLock: true } },
      { new: true },
    );
    assert(locked, 409, "Order status has changed.");
    let refund = await stripeClient().refunds.create(
      { payment_intent: p.paymentIntent, amount: Math.round(o.total * 100) },
      { idempotencyKey: "gb-refund-" + o._id },
    );
    refund = await stripeClient().refunds.retrieve(refund.id);
    assert(
      refund.status === "succeeded",
      409,
      "Refund is not confirmed. Please retry cancellation or contact support.",
    );
    refundId = refund.id;
  }
  return transaction(async (s) => {
    const order = await Order.findOneAndUpdate(
      { _id: o._id, status: { $in: ["Pending", "Confirmed", "Processing"] } },
      {
        $set: {
          status: "Cancelled",
          cancelLock: false,
          cancelledAt: new Date(),
          ...(o.paymentStatus === "Paid"
            ? { paymentStatus: "Refunded", refundId }
            : {}),
        },
      },
      { new: true, session: s },
    );
    assert(order, 409, "Order status has changed.");
    for (const line of order.items)
      await Product.updateOne(
        { _id: line.product },
        { $inc: { stock: line.quantity } },
        { session: s },
      );
    const other = await Order.find({
      batch: o.batch,
      status: { $ne: "Cancelled" },
    }).session(s);
    const payment = await Payment.findById(o.batch).session(s);
    if (refundId)
      payment.refundedAmount = (payment.refundedAmount || 0) + order.total;
    if (!other.length) {
      payment.status = o.paymentStatus === "Paid" ? "Refunded" : "Cancelled";
      if (payment.coupon && !payment.couponReleased) {
        await Coupon.updateOne(
          { _id: payment.coupon, used: { $gt: 0 } },
          { $inc: { used: -1 } },
          { session: s },
        );
        payment.couponReleased = true;
      }
    } else if (
      payment.method === "COD" &&
      other.every((x) => x.paymentStatus === "Paid")
    ) {
      payment.status = "Paid";
      payment.paidAt = new Date();
      payment.amount = other.reduce((total, x) => total + x.total, 0);
    }
    await payment.save({ session: s });
    return order;
  });
}
r.patch("/orders/:id/cancel", async (req, res) => {
  const o = await Order.findOne({
    _id: id(req.params.id),
    customer: req.user._id,
  });
  assert(o, 404, "Order not found.");
  assert(
    ["Pending", "Confirmed"].includes(o.status),
    409,
    "Only pending or confirmed orders can be cancelled.",
  );
  res.json(await cancelOrder(o));
});
const m = Router();
m.use(auth, roles("manager"), managerStore);
m.get("/orders", async (req, res) =>
  res.json(
    await Order.find({ store: req.store._id })
      .populate("customer", "name email")
      .sort("-createdAt"),
  ),
);
m.patch("/orders/:id/status", async (req, res) => {
  const { status } = z
    .object({
      status: z.enum([
        "Confirmed",
        "Processing",
        "Ready for Delivery",
        "Out for Delivery",
        "Delivered",
        "Cancelled",
      ]),
    })
    .parse(req.body);
  const o = await Order.findOne({
    _id: id(req.params.id),
    store: req.store._id,
  });
  assert(o, 404, "Order not found.");
  assert(
    steps[o.status]?.includes(status),
    409,
    "Invalid order status transition.",
  );
  if (status === "Cancelled") return res.json(await cancelOrder(o));
  assert(!o.cancelLock, 409, "Cancellation is being processed.");
  assert(
    o.method === "COD" || o.paymentStatus === "Paid",
    409,
    "Wait for confirmed payment.",
  );
  const updated = await transaction(async (s) => {
    const changes = { status };
    if (status === "Delivered" && o.method === "COD") {
      changes.paymentStatus = "Paid";
      changes.paidAt = new Date();
    }
    const doc = await Order.findOneAndUpdate(
      { _id: o._id, status: o.status, cancelLock: { $ne: true } },
      { $set: changes },
      { new: true, session: s },
    );
    assert(doc, 409, "Order has changed.");
    if (status === "Delivered" && o.method === "COD") {
      const others = await Order.find({
        batch: o.batch,
        status: { $ne: "Cancelled" },
      }).session(s);
      if (others.every((x) => x.paymentStatus === "Paid"))
        await Payment.updateOne(
          { _id: o.batch },
          {
            $set: {
              status: "Paid",
              paidAt: new Date(),
              amount: others.reduce((total, x) => total + x.total, 0),
            },
          },
          { session: s },
        );
    }
    return doc;
  });
  res.json(updated);
});
const callbacks = Router();
callbacks.get("/success", async (req, res) => {
  try {
    const s = await stripeClient().checkout.sessions.retrieve(
      String(req.query.session_id || ""),
    );
    const batch = await settle(s);
    res.redirect(
      config.client +
        "/payment/" +
        (s.payment_status === "paid" ? "success" : "fail") +
        "?batch=" +
        batch,
    );
  } catch (e) {
    console.error("Payment callback:", e.message);
    res.redirect(config.client + "/payment/fail");
  }
});
callbacks.get("/cancel", async (req, res) => {
  try {
    const p = await Payment.findById(id(String(req.query.batch || "")));
    assert(p?.stripeSession, 404, "Payment not found.");
    const result = await cancelStripe(p.stripeSession);
    res.redirect(config.client + "/payment/" + result);
  } catch {
    res.redirect(config.client + "/payment/fail");
  }
});
callbacks.get("/fail", (req, res) =>
  res.redirect(config.client + "/payment/fail"),
);
export { m as managerOrders, callbacks };
export default r;
