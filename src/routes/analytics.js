import { Router } from "express";
import { auth, roles, managerStore } from "../auth.js";
import { Order, Product, User, Store } from "../models.js";
const aggregateOrders = async (match = {}) => {
  const [out] = await Order.aggregate([
    { $match: match },
    {
      $facet: {
        summary: [
          {
            $group: {
              _id: null,
              total: { $sum: 1 },
              pending: {
                $sum: {
                  $cond: [
                    {
                      $in: [
                        "$status",
                        [
                          "Pending",
                          "Confirmed",
                          "Processing",
                          "Ready for Delivery",
                          "Out for Delivery",
                        ],
                      ],
                    },
                    1,
                    0,
                  ],
                },
              },
              completed: {
                $sum: { $cond: [{ $eq: ["$status", "Delivered"] }, 1, 0] },
              },
              cancelled: {
                $sum: { $cond: [{ $eq: ["$status", "Cancelled"] }, 1, 0] },
              },
              revenue: {
                $sum: {
                  $cond: [
                    {
                      $and: [
                        { $eq: ["$paymentStatus", "Paid"] },
                        { $ne: ["$status", "Cancelled"] },
                      ],
                    },
                    "$total",
                    0,
                  ],
                },
              },
            },
          },
        ],
        byStatus: [{ $group: { _id: "$status", value: { $sum: 1 } } }],
        sales: [
          {
            $match: {
              paymentStatus: "Paid",
              status: { $ne: "Cancelled" },
              paidAt: { $type: "date" },
            },
          },
          {
            $group: {
              _id: {
                $dateToString: {
                  format: "%Y-%m-%d",
                  date: "$paidAt",
                  timezone: "Asia/Dhaka",
                },
              },
              value: { $sum: "$total" },
            },
          },
          { $sort: { _id: -1 } },
          { $limit: 14 },
          { $sort: { _id: 1 } },
        ],
      },
    },
  ]);
  return {
    summary: out.summary[0] || {
      total: 0,
      pending: 0,
      completed: 0,
      cancelled: 0,
      revenue: 0,
    },
    byStatus: out.byStatus.map((x) => ({ name: x._id, value: x.value })),
    sales: out.sales.map((x) => ({ name: x._id, value: x.value })),
  };
};
const r = Router();
r.use(auth);
r.get("/admin", roles("admin"), async (req, res) => {
  const [a, users, stores, products] = await Promise.all([
    aggregateOrders(),
    User.aggregate([{ $group: { _id: "$role", total: { $sum: 1 } } }]),
    Store.countDocuments(),
    Product.countDocuments({ active: true }),
  ]);
  res.json({
    ...a,
    stats: {
      customers: users.find((u) => u._id === "customer")?.total || 0,
      managers: users.find((u) => u._id === "manager")?.total || 0,
      stores,
      products,
      orders: a.summary.total,
      pending: a.summary.pending,
      delivered: a.summary.completed,
      revenue: a.summary.revenue,
    },
  });
});
r.get("/manager", roles("manager"), managerStore, async (req, res) => {
  const [a, p] = await Promise.all([
    aggregateOrders({ store: req.store._id }),
    Product.aggregate([
      { $match: { store: req.store._id, active: true } },
      {
        $group: {
          _id: null,
          total: { $sum: 1 },
          available: { $sum: { $cond: [{ $gt: ["$stock", 0] }, 1, 0] } },
          low: {
            $sum: {
              $cond: [
                { $and: [{ $gt: ["$stock", 0] }, { $lte: ["$stock", 5] }] },
                1,
                0,
              ],
            },
          },
          out: { $sum: { $cond: [{ $eq: ["$stock", 0] }, 1, 0] } },
        },
      },
    ]),
  ]);
  const stock = p[0] || { total: 0, available: 0, low: 0, out: 0 };
  res.json({
    ...a,
    stats: {
      products: stock.total,
      available: stock.available,
      lowStock: stock.low,
      outOfStock: stock.out,
      orders: a.summary.total,
      pending: a.summary.pending,
      completed: a.summary.completed,
      sales: a.summary.revenue,
    },
  });
});
r.get("/customer", roles("customer"), async (req, res) => {
  const a = await aggregateOrders({ customer: req.user._id });
  const recent = await Order.find({ customer: req.user._id })
    .sort("-createdAt")
    .limit(5);
  res.json({
    ...a,
    stats: {
      orders: a.summary.total,
      pending: a.summary.pending,
      completed: a.summary.completed,
      cancelled: a.summary.cancelled,
    },
    recent,
  });
});
export default r;
