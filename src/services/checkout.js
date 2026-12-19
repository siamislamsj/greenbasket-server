import crypto from "node:crypto";
import { Cart, Product, Store, Coupon, Order, Payment } from "../models.js";
import { assert, money, transaction } from "../utils.js";
const deliveryPerStore = 60;
export const effectivePrice = (p) => (p.salePrice > 0 ? p.salePrice : p.price);
export const calculateTotals = (groups, percent = 0) =>
  groups.map((group) => {
    const subtotal = money(
      group.items.reduce((n, i) => n + i.price * i.quantity, 0),
    );
    const discount = money((subtotal * percent) / 100);
    return {
      ...group,
      subtotal,
      discount,
      deliveryFee: deliveryPerStore,
      total: money(subtotal - discount + deliveryPerStore),
    };
  });
export async function quote(user, code, session) {
  const cart = await Cart.find({ user })
    .populate("product")
    .session(session || null);
  assert(cart.length, 400, "Your cart is empty.");
  const byStore = new Map();
  for (const row of cart) {
    const p = row.product;
    assert(
      p?.active && p.stock >= row.quantity,
      409,
      "A cart item is unavailable or out of stock.",
    );
    const store = await Store.findOne({ _id: p.store, active: true }).session(
      session || null,
    );
    assert(store, 409, "A store in your cart is inactive.");
    const key = String(p.store);
    if (!byStore.has(key))
      byStore.set(key, { store: p.store, storeName: store.name, items: [] });
    byStore
      .get(key)
      .items.push({
        product: p._id,
        name: p.name,
        image: p.image,
        unit: p.unit,
        quantity: row.quantity,
        price: effectivePrice(p),
      });
  }
  let coupon = null;
  if (code) {
    coupon = await Coupon.findOne({
      code: code.trim().toUpperCase(),
      active: true,
      expiresAt: { $gt: new Date() },
      $expr: { $lt: ["$used", "$limit"] },
    }).session(session || null);
    assert(coupon, 400, "Coupon is invalid, expired or used up.");
  }
  const groups = calculateTotals([...byStore.values()], coupon?.percent || 0),
    sum = (key) => money(groups.reduce((a, g) => a + g[key], 0));
  return {
    groups,
    subtotal: sum("subtotal"),
    discount: sum("discount"),
    deliveryFee: sum("deliveryFee"),
    total: sum("total"),
    coupon: coupon
      ? { id: coupon._id, code: coupon.code, percent: coupon.percent }
      : null,
  };
}
export async function clearPurchased(user, lines, s) {
  for (const line of lines) {
    const row = await Cart.findOne({ user, product: line.product }).session(s);
    if (!row) continue;
    if (row.quantity <= line.quantity) await row.deleteOne({ session: s });
    else {
      row.quantity -= line.quantity;
      await row.save({ session: s });
    }
  }
}
export async function createBatch(user, delivery, method, code) {
  return transaction(async (s) => {
    const q = await quote(user, code, s);
    if (q.coupon) {
      const c = await Coupon.findOneAndUpdate(
        {
          _id: q.coupon.id,
          active: true,
          expiresAt: { $gt: new Date() },
          $expr: { $lt: ["$used", "$limit"] },
        },
        { $inc: { used: 1 } },
        { session: s },
      );
      assert(c, 409, "Coupon usage limit reached.");
    }
    for (const group of q.groups)
      for (const p of group.items) {
        const changed = await Product.updateOne(
          { _id: p.product, active: true, stock: { $gte: p.quantity } },
          { $inc: { stock: -p.quantity } },
          { session: s },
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
          amount: q.total,
          method,
          status: "Unpaid",
          coupon: q.coupon?.id,
          cartLines: q.groups.flatMap((g) =>
            g.items.map((i) => ({ product: i.product, quantity: i.quantity })),
          ),
        },
      ],
      { session: s },
    );
    const orders = await Order.create(
      q.groups.map((g) => ({
        ...g,
        number: "GB-" + crypto.randomBytes(5).toString("hex").toUpperCase(),
        customer: user,
        batch: batch._id,
        delivery,
        method,
        paymentStatus: "Unpaid",
      })),
      { session: s },
    );
    batch.orders = orders.map((o) => o._id);
    if (method === "COD") batch.transactionId = "COD-" + batch._id;
    await batch.save({ session: s });
    if (method === "COD") await clearPurchased(user, batch.cartLines, s);
    return batch;
  });
}
export async function releaseBatch(batchId, status = "Cancelled") {
  return transaction(async (s) => {
    const p = await Payment.findOneAndUpdate(
      { _id: batchId, method: "Stripe", status: "Unpaid" },
      { $set: { status } },
      { new: true, session: s },
    );
    if (!p) return false;
    const orders = await Order.find({
      batch: batchId,
      status: { $ne: "Cancelled" },
    }).session(s);
    for (const o of orders) {
      for (const line of o.items)
        await Product.updateOne(
          { _id: line.product },
          { $inc: { stock: line.quantity } },
          { session: s },
        );
      o.status = "Cancelled";
      o.cancelledAt = new Date();
      await o.save({ session: s });
    }
    if (p.coupon && !p.couponReleased) {
      await Coupon.updateOne(
        { _id: p.coupon, used: { $gt: 0 } },
        { $inc: { used: -1 } },
        { session: s },
      );
      p.couponReleased = true;
      await p.save({ session: s });
    }
    return true;
  });
}
export async function markPaid(
  batchId,
  { transactionId, paymentIntent, amount },
) {
  return transaction(async (s) => {
    const p = await Payment.findById(batchId).session(s);
    assert(p && p.method === "Stripe", 404, "Payment not found.");
    assert(
      Math.round(p.amount * 100) === amount,
      409,
      "Payment amount mismatch.",
    );
    if (p.status === "Paid") return p;
    assert(p.status === "Unpaid", 409, "Payment no longer pending.");
    p.status = "Paid";
    p.transactionId = transactionId;
    p.paymentIntent = paymentIntent;
    p.paidAt = new Date();
    await p.save({ session: s });
    await Order.updateMany(
      { batch: p._id },
      { $set: { paymentStatus: "Paid", paidAt: p.paidAt } },
      { session: s },
    );
    await clearPurchased(p.customer, p.cartLines, s);
    return p;
  });
}
