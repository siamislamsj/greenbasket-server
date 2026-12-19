import mongoose from "mongoose";
import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { Category, Store, Product, Media, Review } from "../models.js";
import { auth, roles, managerStore } from "../auth.js";
import { assert, id, escapeRegex } from "../utils.js";
const r = Router(),
  objectId = z.string().refine((v) => /^[a-f0-9]{24}$/i.test(v), "Invalid ID");
export const productInput = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().min(5).max(2000),
    category: objectId,
    image: z
      .string()
      .max(1500)
      .refine(
        (v) =>
          /^https:\/\//.test(v) ||
          /^\/api\/media\/[a-f0-9]{24}$/.test(v) ||
          /^\/images\/[a-z0-9-]+\.jpg$/.test(v),
        "Choose an uploaded image or HTTPS image URL",
      ),
    unit: z.string().trim().min(1).max(40),
    price: z.coerce.number().finite().positive().max(1000000),
    salePrice: z.coerce.number().finite().min(0).default(0),
    stock: z.coerce.number().int().min(0).max(100000),
    featured: z.boolean().default(false),
  })
  .refine(
    (v) => v.salePrice === 0 || v.salePrice < v.price,
    "Discounted price must be lower than regular price",
  );
const populated = (q) =>
  q.populate("category", "name image").populate("store", "name");
r.get("/categories", async (req, res) =>
  res.json(await Category.find().sort("name")),
);
r.get("/stores", async (req, res) =>
  res.json(await Store.find({ active: true }).select("name")),
);
r.get("/products", async (req, res) => {
  const q = z
    .object({
      search: z.string().max(120).optional(),
      category: objectId.optional(),
      store: objectId.optional(),
      min: z.coerce.number().min(0).optional(),
      max: z.coerce.number().min(0).optional(),
      available: z.enum(["true", "false"]).optional(),
      offers: z.enum(["true", "false"]).optional(),
      featured: z.enum(["true", "false"]).optional(),
      sort: z
        .enum(["newest", "price-asc", "price-desc", "rating", "name"])
        .default("newest"),
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(48).default(12),
    })
    .parse(req.query);
  const stores = await Store.find({ active: true }).distinct("_id"),
    where = { active: true, store: { $in: stores } };
  if (q.store)
    where.store = { $in: stores.filter((s) => String(s) === q.store) };
  if (q.category) where.category = q.category;
  if (q.search) {
    const re = new RegExp(escapeRegex(q.search), "i");
    const [cats, ss] = await Promise.all([
      Category.find({ name: re }).distinct("_id"),
      Store.find({ name: re, active: true }).distinct("_id"),
    ]);
    where.$or = [
      { name: re },
      { description: re },
      { category: { $in: cats } },
      { store: { $in: ss } },
    ];
  }
  if (q.available === "true") where.stock = { $gt: 0 };
  if (q.featured === "true") where.featured = true;
  if (q.offers === "true") where.salePrice = { $gt: 0 };
  const agg = [
    {
      $match: where.category
        ? { ...where, category: new mongoose.Types.ObjectId(where.category) }
        : where,
    },
    {
      $addFields: {
        effectivePrice: {
          $cond: [{ $gt: ["$salePrice", 0] }, "$salePrice", "$price"],
        },
      },
    },
  ];
  if (q.min !== undefined || q.max !== undefined)
    agg.push({
      $match: {
        effectivePrice: {
          ...(q.min !== undefined ? { $gte: q.min } : {}),
          ...(q.max !== undefined ? { $lte: q.max } : {}),
        },
      },
    });
  const sort = {
    newest: { createdAt: -1 },
    "price-asc": { effectivePrice: 1 },
    "price-desc": { effectivePrice: -1 },
    rating: { rating: -1 },
    name: { name: 1 },
  }[q.sort];
  sort._id = 1;
  const [result] = await Product.aggregate([
    ...agg,
    {
      $facet: {
        items: [
          { $sort: sort },
          { $skip: (q.page - 1) * q.limit },
          { $limit: q.limit },
        ],
        count: [{ $count: "n" }],
      },
    },
  ]);
  const items = await Product.populate(result.items, [
    { path: "category", select: "name image" },
    { path: "store", select: "name" },
  ]);
  const total = result.count[0]?.n || 0;
  res.json({
    items,
    total,
    page: q.page,
    pages: Math.max(1, Math.ceil(total / q.limit)),
  });
});
r.get("/products/:id", async (req, res) => {
  const p = await populated(
    Product.findOne({ _id: id(req.params.id), active: true }),
  );
  assert(
    p && p.store && (await Store.exists({ _id: p.store._id, active: true })),
    404,
    "Product unavailable.",
  );
  res.json(p);
});
r.get("/products/:id/reviews", async (req, res) =>
  res.json(
    await Review.find({ product: id(req.params.id) })
      .populate("user", "name photo")
      .sort("-createdAt")
      .limit(100),
  ),
);
r.get("/media/:id", async (req, res) => {
  const m = await Media.findById(id(req.params.id));
  assert(m, 404, "Image not found.");
  res
    .type(m.contentType)
    .set("Cache-Control", "public, max-age=86400")
    .send(m.data);
});
const m = Router();
m.use(auth, roles("manager"), managerStore);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024, files: 1 },
});
m.post("/upload", upload.single("image"), async (req, res) => {
  const b = req.file?.buffer;
  assert(b, 400, "Select an image.");
  let type =
    b[0] === 255 && b[1] === 216 && b[2] === 255
      ? "image/jpeg"
      : b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : b.toString("ascii", 0, 4) === "RIFF" &&
            b.toString("ascii", 8, 12) === "WEBP"
          ? "image/webp"
          : null;
  assert(type, 400, "Only JPEG, PNG or WebP images are allowed.");
  const doc = await Media.create({
    data: b,
    contentType: type,
    owner: req.user._id,
  });
  res.status(201).json({ url: "/api/media/" + doc._id });
});
m.get("/products", async (req, res) =>
  res.json(
    await populated(Product.find({ store: req.store._id, active: true })).sort(
      "-createdAt",
    ),
  ),
);
m.get("/store", (req, res) => res.json(req.store));
m.post("/products", async (req, res) => {
  const v = productInput.parse(req.body);
  assert(
    await Category.exists({ _id: v.category }),
    400,
    "Category not found.",
  );
  const p = await Product.create({ ...v, store: req.store._id });
  res.status(201).json(p);
});
m.patch("/products/:id", async (req, res) => {
  const v = productInput.parse(req.body);
  assert(
    await Category.exists({ _id: v.category }),
    400,
    "Category not found.",
  );
  const p = await Product.findOneAndUpdate(
    { _id: id(req.params.id), store: req.store._id, active: true },
    { $set: v },
    { new: true, runValidators: true },
  );
  assert(p, 404, "Product not found in your store.");
  res.json(p);
});
m.delete("/products/:id", async (req, res) => {
  const p = await Product.findOneAndUpdate(
    { _id: id(req.params.id), store: req.store._id, active: true },
    { $set: { active: false } },
  );
  assert(p, 404, "Product not found in your store.");
  res.json({ message: "Product removed." });
});
export { m as managerCatalog };
export default r;
