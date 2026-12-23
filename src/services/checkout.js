import crypto from "node:crypto";
import { Cart, Product, Store, Coupon, Order, Payment } from "../models.js";
import { assert, money, transaction } from "../utils.js";
import { config } from "../config.js";
export const deliveryRates = () => ({ dhaka: config.deliveryFee, "outside-dhaka": config.outsideDeliveryFee });
export function effectivePrice(product) {
  if (product.salePrice > 0) {
    return product.salePrice;
  }

  return product.price;
}

export function calculateTotals(groups, percent = 0, region = "dhaka") {
  const deliveryPerStore = deliveryRates()[region];
  assert(deliveryPerStore !== undefined, 400, "Choose a valid delivery region.");
  const totals = [];

  for (const group of groups) {
    let subtotal = 0;

    for (const item of group.items) {
      subtotal += item.price * item.quantity;
    }

    subtotal = money(subtotal);
    const discount = money((subtotal * percent) / 100);
    const total = money(subtotal - discount + deliveryPerStore);

    totals.push({
      ...group,
      subtotal,
      discount,
      deliveryFee: deliveryPerStore,
      total,
    });
  }

  return totals;
}

export async function quote(user, code, session, region = "dhaka") {
  const cart = await Cart.find({
    user,
  })
    .populate("product")
    .session(session || null);
  assert(cart.length, 400, "Your cart is empty.");
  const byStore = new Map();
  for (const row of cart) {
    const product = row.product;
    assert(
      product?.active && product.stock >= row.quantity,
      409,
      "A cart item is unavailable or out of stock.",
    );
    const store = await Store.findOne({
      _id: product.store,
      active: true,
    }).session(session || null);
    assert(store, 409, "A store in your cart is inactive.");
    const key = String(product.store);
    if (!byStore.has(key)) {
      byStore.set(key, {
        store: product.store,
        storeName: store.name,
        items: [],
      });
    }
    byStore.get(key).items.push({
      product: product._id,
      name: product.name,
      image: product.image,
      unit: product.unit,
      quantity: row.quantity,
      price: effectivePrice(product),
    });
  }
  let coupon = null;
  if (code) {
    coupon = await Coupon.findOne({
      code: code.trim().toUpperCase(),
      active: true,
      expiresAt: {
        $gt: new Date(),
      },
      $expr: {
        $lt: ["$used", "$limit"],
      },
    }).session(session || null);
    assert(coupon, 400, "Coupon is invalid, expired or used up.");
  }
  const groups = calculateTotals([...byStore.values()], coupon?.percent || 0, region);
  const sum = (key) =>
    money(groups.reduce((total, storeGroup) => total + storeGroup[key], 0));
  return {
    groups,
    region,
    deliveryRates: deliveryRates(),
    subtotal: sum("subtotal"),
    discount: sum("discount"),
    deliveryFee: sum("deliveryFee"),
    total: sum("total"),
    coupon: coupon
      ? {
          id: coupon._id,
          code: coupon.code,
          percent: coupon.percent,
        }
      : null,
  };
}
export async function clearPurchased(user, lines, session) {
  for (const line of lines) {
    const row = await Cart.findOne({
      user,
      product: line.product,
    }).session(session);
    if (!row) {
      continue;
    }
    if (row.quantity <= line.quantity) {
      await row.deleteOne({
        session,
      });
    } else {
      row.quantity -= line.quantity;
      await row.save({
        session,
      });
    }
  }
}
export async function createBatch(user, delivery, method, code) {
  return transaction(async (session) => {
    const orderQuote = await quote(user, code, session, delivery.region);
    if (orderQuote.coupon) {
      const coupon = await Coupon.findOneAndUpdate(
        {
          _id: orderQuote.coupon.id,
          active: true,
          expiresAt: {
            $gt: new Date(),
          },
          $expr: {
            $lt: ["$used", "$limit"],
          },
        },
        {
          $inc: {
            used: 1,
          },
        },
        {
          session,
        },
      );
      assert(coupon, 409, "Coupon usage limit reached.");
    }
    for (const group of orderQuote.groups)
      for (const item of group.items) {
        const changed = await Product.updateOne(
          {
            _id: item.product,
            active: true,
            stock: {
              $gte: item.quantity,
            },
          },
          {
            $inc: {
              stock: -item.quantity,
            },
          },
          {
            session,
          },
        );
        assert(
          changed.modifiedCount,
          409,
          "Stock changed. Please refresh your cart.",
        );
      }
    const [batch] = await Payment.create(
      [
        {
          customer: user,
          amount: orderQuote.total,
          method,
          status: "Unpaid",
          coupon: orderQuote.coupon?.id,
          cartLines: orderQuote.groups.flatMap((storeGroup) =>
            storeGroup.items.map((item) => ({
              product: item.product,
              quantity: item.quantity,
            })),
          ),
        },
      ],
      {
        session,
      },
    );
    const orders = await Order.create(
      orderQuote.groups.map((storeGroup) => ({
        ...storeGroup,
        number: "GB-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
        customer: user,
        batch: batch._id,
        delivery,
        tracking: [{ status: "Pending", at: new Date() }],
        method,
        paymentStatus: "Unpaid",
      })),
      {
        session,
        ordered: true,
      },
    );
    batch.orders = orders.map((order) => order._id);
    if (method === "COD") {
      batch.transactionId = "COD-" + batch._id;
    }
    await batch.save({
      session,
    });
    if (method === "COD") {
      await clearPurchased(user, batch.cartLines, session);
    }
    return batch;
  });
}
export async function releaseBatch(batchId, status = "Cancelled") {
  return transaction(async (session) => {
    const payment = await Payment.findOneAndUpdate(
      {
        _id: batchId,
        method: "Stripe",
        status: "Unpaid",
      },
      {
        $set: {
          status,
        },
      },
      {
        new: true,
        session,
      },
    );
    if (!payment) {
      return false;
    }
    const orders = await Order.find({
      batch: batchId,
      status: {
        $ne: "Cancelled",
      },
    }).session(session);
    for (const order of orders) {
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
      const fromStatus = order.status;
      order.status = "Cancelled";
      order.cancelledAt = new Date();
      order.tracking.push({ status: "Cancelled", fromStatus, at: order.cancelledAt });
      await order.save({
        session,
      });
    }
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
      await payment.save({
        session,
      });
    }
    return true;
  });
}
export async function markPaid(
  batchId,
  { transactionId, paymentIntent, amount },
) {
  return transaction(async (session) => {
    const payment = await Payment.findById(batchId).session(session);
    assert(payment && payment.method === "Stripe", 404, "Payment not found.");
    assert(
      Math.round(payment.amount * 100) === amount,
      409,
      "Payment amount mismatch.",
    );
    if (payment.status === "Paid") {
      return payment;
    }
    assert(payment.status === "Unpaid", 409, "Payment no longer pending.");
    payment.status = "Paid";
    payment.transactionId = transactionId;
    payment.paymentIntent = paymentIntent;
    payment.paidAt = new Date();
    await payment.save({
      session,
    });
    await Order.updateMany(
      {
        batch: payment._id,
      },
      {
        $set: {
          paymentStatus: "Paid",
          paidAt: payment.paidAt,
        },
      },
      {
        session,
      },
    );
    await clearPurchased(payment.customer, payment.cartLines, session);
    return payment;
  });
}
