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
const customerRouter = Router();
customerRouter.use(auth, roles("customer"));
const code = z.string().trim().max(24).optional();
const region = z.enum(["dhaka", "outside-dhaka"]).default("dhaka");
const delivery = z.object({
  region,
  name: z.string().trim().min(2).max(100),
  phone: z
    .string()
    .trim()
    .regex(/^[+\d\s-]{7,20}$/, "Enter a valid contact number."),
  address: z.string().trim().min(8).max(500),
});
customerRouter.post("/checkout/quote", async (req, res) =>
  res.json(await quote(req.user._id, code.parse(req.body.coupon), null, region.parse(req.body.region))),
);
customerRouter.post("/checkout", async (req, res) => {
  const checkoutData = z
    .object({
      delivery,
      method: z.enum(["COD", "Stripe"]),
      coupon: code,
    })
    .parse(req.body);
  if (checkoutData.method === "Stripe") {
    stripeClient();
  }
  const batch = await createBatch(
    req.user._id,
    checkoutData.delivery,
    checkoutData.method,
    checkoutData.coupon,
  );
  if (checkoutData.method === "COD") {
    return res.status(201).json({
      batch: batch._id,
      message: "Order placed successfully.",
    });
  }
  try {
    const url = await startStripe(batch);
    res.status(201).json({
      batch: batch._id,
      url,
    });
  } catch (error) {
    await releaseBatch(batch._id, "Failed");
    throw error;
  }
});
customerRouter.get("/orders", async (req, res) =>
  res.json(
    await Order.find({
      customer: req.user._id,
    }).sort("-createdAt"),
  ),
);
customerRouter.get("/orders/:id/receipt", async (req, res) => {
  const order = await Order.findOne({
    _id: id(req.params.id),
    customer: req.user._id,
  }).select(
    "number storeName delivery items subtotal discount deliveryFee total method paymentStatus status tracking receivedAt receiptComment createdAt",
  );
  assert(order, 404, "Order not found.");
  res.set("Cache-Control", "private, no-store");
  res.json(order);
});
customerRouter.patch("/orders/:id/received", async (req, res) => {
  const { comment } = z.object({ comment: z.string().trim().max(500).default("") }).parse(req.body);
  const order = await Order.findOneAndUpdate(
    { _id: id(req.params.id), customer: req.user._id, status: "Delivered", receivedAt: null },
    { $set: { receivedAt: new Date(), receiptComment: comment } },
    { new: true, runValidators: true },
  );
  assert(order, 409, "Only a delivered order can be confirmed as received once.");
  res.json(order);
});
customerRouter.get("/payments/:id", async (req, res) => {
  const payment = await Payment.findOne({
    _id: id(req.params.id),
    customer: req.user._id,
  }).populate("orders", "number status paymentStatus");
  assert(payment, 404, "Payment not found.");
  res.json(payment);
});
const steps = {
  Pending: ["Confirmed", "Processing", "Cancelled"],
  Confirmed: ["Processing", "Cancelled"],
  Processing: ["Ready for Delivery", "Cancelled"],
  "Ready for Delivery": ["Out for Delivery"],
  "Out for Delivery": ["Delivered"],
};
async function cancelOrder(orderValue) {
  assert(
    ["Pending", "Confirmed", "Processing"].includes(orderValue.status),
    409,
    "Order can no longer be cancelled.",
  );
  const payment = await Payment.findById(orderValue.batch);
  if (orderValue.method === "Stripe" && payment.status === "Unpaid") {
    assert(
      payment.stripeSession,
      409,
      "Payment initialization pending. Please retry.",
    );
    await cancelStripe(payment.stripeSession);
    const newer = await Order.findById(orderValue._id);
    assert(
      newer.status === "Cancelled",
      409,
      "Payment completed; retry cancellation.",
    );
    return newer;
  }
  let refundId;
  if (orderValue.method === "Stripe" && orderValue.paymentStatus === "Paid") {
    assert(
      payment.paymentIntent,
      409,
      "Payment reference missing. Contact support.",
    );
    const locked = await Order.findOneAndUpdate(
      {
        _id: orderValue._id,
        status: {
          $in: ["Pending", "Confirmed", "Processing"],
        },
      },
      {
        $set: {
          cancelLock: true,
        },
      },
      {
        new: true,
      },
    );
    assert(locked, 409, "Order status has changed.");
    let refund = await stripeClient().refunds.create(
      {
        payment_intent: payment.paymentIntent,
        amount: Math.round(orderValue.total * 100),
      },
      {
        idempotencyKey: "gb-refund-" + orderValue._id,
      },
    );
    refund = await stripeClient().refunds.retrieve(refund.id);
    assert(
      refund.status === "succeeded",
      409,
      "Refund is not confirmed. Please retry cancellation or contact support.",
    );
    refundId = refund.id;
  }
  return transaction(async (session) => {
    const order = await Order.findOneAndUpdate(
      {
        _id: orderValue._id,
        status: {
          $in: ["Pending", "Confirmed", "Processing"],
        },
      },
      {
        $push: { tracking: { status: "Cancelled", at: new Date() } },
        $set: {
          status: "Cancelled",
          cancelLock: false,
          cancelledAt: new Date(),
          ...(orderValue.paymentStatus === "Paid"
            ? {
                paymentStatus: "Refunded",
                refundId,
              }
            : {}),
        },
      },
      {
        new: true,
        session,
      },
    );
    assert(order, 409, "Order status has changed.");
    for (const line of order.items)
      await Product.updateOne(
        {
          _id: line.product,
        },
        {
          $inc: {
            stock: line.quantity,
          },
        },
        {
          session,
        },
      );
    const other = await Order.find({
      batch: orderValue.batch,
      status: {
        $ne: "Cancelled",
      },
    }).session(session);
    const payment = await Payment.findById(orderValue.batch).session(session);
    if (refundId) {
      payment.refundedAmount = (payment.refundedAmount || 0) + order.total;
    }
    if (!other.length) {
      payment.status =
        orderValue.paymentStatus === "Paid" ? "Refunded" : "Cancelled";
      if (payment.coupon && !payment.couponReleased) {
        await Coupon.updateOne(
          {
            _id: payment.coupon,
            used: {
              $gt: 0,
            },
          },
          {
            $inc: {
              used: -1,
            },
          },
          {
            session,
          },
        );
        payment.couponReleased = true;
      }
    } else if (
      payment.method === "COD" &&
      other.every((otherOrder) => otherOrder.paymentStatus === "Paid")
    ) {
      payment.status = "Paid";
      payment.paidAt = new Date();
      payment.amount = other.reduce(
        (total, otherOrder) => total + otherOrder.total,
        0,
      );
    }
    await payment.save({
      session,
    });
    return order;
  });
}
customerRouter.patch("/orders/:id/cancel", async (req, res) => {
  const order = await Order.findOne({
    _id: id(req.params.id),
    customer: req.user._id,
  });
  assert(order, 404, "Order not found.");
  assert(
    ["Pending", "Confirmed"].includes(order.status),
    409,
    "Only pending or confirmed orders can be cancelled.",
  );
  res.json(await cancelOrder(order));
});
function managerOrderView(order, canViewCustomerContact) {
  const delivery = { address: order.delivery?.address, region: order.delivery?.region };
  if (canViewCustomerContact) {
    delivery.name = order.delivery?.name;
    delivery.phone = order.delivery?.phone;
  }

  return {
    _id: order._id,
    number: order.number,
    items: order.items,
    delivery,
    total: order.total,
    method: order.method,
    paymentStatus: order.paymentStatus,
    status: order.status,
    tracking: order.tracking,
    receivedAt: order.receivedAt,
    receiptComment: order.receiptComment,
    createdAt: order.createdAt,
  };
}

const managerRouter = Router();
managerRouter.use(auth, roles("manager"), managerStore, (req, res, next) => {
  res.set("Cache-Control", "private, no-store");
  next();
});

managerRouter.get("/orders", async (req, res) => {
  const canViewCustomerContact = req.user.canViewCustomerContact === true;
  const fields =
    "number items delivery.address delivery.region total method paymentStatus status tracking receivedAt receiptComment createdAt";
  const orders = await Order.find({ store: req.store._id })
    .select(
      canViewCustomerContact
        ? fields + " delivery.name delivery.phone"
        : fields,
    )
    .sort("-createdAt");
  res.json(
    orders.map((order) => managerOrderView(order, canViewCustomerContact)),
  );
});
export function orderUpdateInput(allowCancel = false) {
  const allowed = ["Confirmed", "Processing", "Ready for Delivery", "Out for Delivery", "Delivered"];
  if (allowCancel) allowed.push("Cancelled");
  return z.object({
    status: z.enum(allowed).optional(),
    note: z.string().trim().max(500).default(""),
  }).refine((value) => value.status || value.note, "Choose a status or enter a progress comment.");
}
export async function changeOrderStatus(orderId, status, storeId, note = "", actorRole) {
  const order = await Order.findOne({
    _id: id(orderId),
    ...(storeId ? { store: storeId } : {}),
  });
  assert(order, 404, "Order not found.");
  const tracking = (value) => ({ status: value, fromStatus: order.status, at: new Date(), ...(note ? { note } : {}), ...(actorRole ? { actorRole } : {}) });
  if (!status) {
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, status: order.status, ...(storeId ? { store: storeId } : {}) },
      { $push: { tracking: tracking(order.status) } },
      { new: true, runValidators: true },
    );
    assert(updated, 409, "Order has changed. Try again.");
    return updated;
  }
  assert(
    steps[order.status]?.includes(status),
    409,
    "Invalid order status transition.",
  );
  if (status === "Cancelled") {
    assert(!note, 400, "Cancel the order first, then add a separate comment.");
    return cancelOrder(order);
  }
  assert(!order.cancelLock, 409, "Cancellation is being processed.");
  assert(
    order.method === "COD" || order.paymentStatus === "Paid",
    409,
    "Wait for confirmed payment.",
  );
  const updated = await transaction(async (session) => {
    const changes = {
      status,
    };
    if (status === "Delivered" && order.method === "COD") {
      changes.paymentStatus = "Paid";
      changes.paidAt = new Date();
    }
    const updatedOrder = await Order.findOneAndUpdate(
      {
        _id: order._id,
        status: order.status,
        cancelLock: {
          $ne: true,
        },
      },
      {
        $set: changes,
        $push: { tracking: tracking(status) },
      },
      {
        new: true,
        session,
      },
    );
    assert(updatedOrder, 409, "Order has changed.");
    if (status === "Delivered" && order.method === "COD") {
      const others = await Order.find({
        batch: order.batch,
        status: {
          $ne: "Cancelled",
        },
      }).session(session);
      if (others.every((otherOrder) => otherOrder.paymentStatus === "Paid")) {
        await Payment.updateOne(
          {
            _id: order.batch,
          },
          {
            $set: {
              status: "Paid",
              paidAt: new Date(),
              amount: others.reduce(
                (total, otherOrder) => total + otherOrder.total,
                0,
              ),
            },
          },
          {
            session,
          },
        );
      }
    }
    return updatedOrder;
  });
  return updated;
}
managerRouter.patch("/orders/:id/status", async (req, res) => {
  const { status, note } = orderUpdateInput(true).parse(req.body);
  const updated = await changeOrderStatus(req.params.id, status, req.store._id, note, "manager");
  res.json(managerOrderView(updated, req.user.canViewCustomerContact === true));
});
const callbacks = Router();
callbacks.get("/success", async (req, res) => {
  try {
    const checkoutSession = await stripeClient().checkout.sessions.retrieve(
      String(req.query.session_id || ""),
    );
    const batch = await settle(checkoutSession);
    res.redirect(
      config.client +
        "/payment/" +
        (checkoutSession.payment_status === "paid" ? "success" : "fail") +
        "?batch=" +
        batch,
    );
  } catch (error) {
    console.error("Payment callback:", error.message);
    res.redirect(config.client + "/payment/fail");
  }
});
callbacks.get("/cancel", async (req, res) => {
  try {
    const payment = await Payment.findById(id(String(req.query.batch || "")));
    assert(payment?.stripeSession, 404, "Payment not found.");
    const result = await cancelStripe(payment.stripeSession);
    res.redirect(config.client + "/payment/" + result);
  } catch {
    res.redirect(config.client + "/payment/fail");
  }
});
callbacks.get("/fail", (req, res) =>
  res.redirect(config.client + "/payment/fail"),
);
export { managerRouter as managerOrders, callbacks };
export default customerRouter;
