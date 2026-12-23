import mongoose from "mongoose";
import { Router } from "express";
import multer from "multer";
import rateLimit from "express-rate-limit";
import { z } from "zod";
import { Category, Store, Product, Media, Review } from "../models.js";
import { auth, roles, managerStore } from "../auth.js";
import { assert, id, escapeRegex } from "../utils.js";
import { searchAlias } from "../searchAliases.js";
const router = Router();
const objectId = z
  .string()
  .refine((value) => /^[a-f0-9]{24}$/i.test(value), "Invalid ID");
export const productInput = z
  .object({
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().min(5).max(2000),
    category: objectId,
    image: z
      .string()
      .max(1500)
      .refine(
        (imageUrl) =>
          /^https:\/\//.test(imageUrl) ||
          /^\/api\/media\/[a-f0-9]{24}$/.test(imageUrl) ||
          /^\/images\/[a-z0-9-]+\.jpg$/.test(imageUrl),
        "Choose an uploaded image or HTTPS image URL",
      ),
    unit: z.string().trim().min(1).max(40),
    price: z.coerce.number().finite().positive().max(1000000),
    salePrice: z.coerce.number().finite().min(0).default(0),
    stock: z.coerce.number().int().min(0).max(100000),
    featured: z.boolean().default(false),
  })
  .refine(
    (productData) =>
      productData.salePrice === 0 || productData.salePrice < productData.price,
    "Discounted price must be lower than regular price",
  );
const populated = (query) =>
  query.populate("category", "name image").populate("store", "name");
router.get("/categories", async (req, res) =>
  res.json(await Category.find().sort("name")),
);
router.get("/stores", async (req, res) =>
  res.json(
    await Store.find({
      active: true,
    }).select("name"),
  ),
);
router.get("/products", async (req, res) => {
  const filters = z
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
  const stores = await Store.find({
    active: true,
  }).distinct("_id");
  const where = {
    active: true,
    store: {
      $in: stores,
    },
  };
  if (filters.store) {
    where.store = {
      $in: stores.filter((storeId) => String(storeId) === filters.store),
    };
  }
  if (filters.category) {
    where.category = filters.category;
  }
  if (filters.search) {
    const alias = searchAlias(filters.search);
    const searchPattern = new RegExp(escapeRegex(alias?.term || filters.search.trim()), "i");
    if (alias?.nameOnly) {
      where.name = searchPattern;
    } else {
      const [matchingCategories, matchingStores] = await Promise.all([
        Category.find({
          name: searchPattern,
        }).distinct("_id"),
        Store.find({
          name: searchPattern,
          active: true,
        }).distinct("_id"),
      ]);
      where.$or = [
        {
          name: searchPattern,
        },
        {
          description: searchPattern,
        },
        {
          category: {
            $in: matchingCategories,
          },
        },
        {
          store: {
            $in: matchingStores,
          },
        },
      ];
    }
  }
  if (filters.available === "true") {
    where.stock = {
      $gt: 0,
    };
  }
  if (filters.featured === "true") {
    where.featured = true;
  }
  if (filters.offers === "true") {
    where.salePrice = {
      $gt: 0,
    };
  }
  const pipeline = [
    {
      $match: where.category
        ? {
            ...where,
            category: new mongoose.Types.ObjectId(where.category),
          }
        : where,
    },
    {
      $addFields: {
        effectivePrice: {
          $cond: [
            {
              $gt: ["$salePrice", 0],
            },
            "$salePrice",
            "$price",
          ],
        },
      },
    },
  ];
  if (filters.min !== undefined || filters.max !== undefined) {
    pipeline.push({
      $match: {
        effectivePrice: {
          ...(filters.min !== undefined
            ? {
                $gte: filters.min,
              }
            : {}),
          ...(filters.max !== undefined
            ? {
                $lte: filters.max,
              }
            : {}),
        },
      },
    });
  }
  const sort = {
    newest: {
      createdAt: -1,
    },
    "price-asc": {
      effectivePrice: 1,
    },
    "price-desc": {
      effectivePrice: -1,
    },
    rating: {
      rating: -1,
    },
    name: {
      name: 1,
    },
  }[filters.sort];
  sort._id = 1;
  const [result] = await Product.aggregate([
    ...pipeline,
    {
      $facet: {
        items: [
          {
            $sort: sort,
          },
          {
            $skip: (filters.page - 1) * filters.limit,
          },
          {
            $limit: filters.limit,
          },
        ],
        count: [
          {
            $count: "n",
          },
        ],
      },
    },
  ]);
  const items = await Product.populate(result.items, [
    {
      path: "category",
      select: "name image",
    },
    {
      path: "store",
      select: "name",
    },
  ]);
  const total = result.count[0]?.n || 0;
  res.json({
    items,
    total,
    page: filters.page,
    pages: Math.max(1, Math.ceil(total / filters.limit)),
  });
});
router.get("/products/:id", async (req, res) => {
  const product = await populated(
    Product.findOne({
      _id: id(req.params.id),
      active: true,
    }),
  );
  assert(
    product &&
      product.store &&
      (await Store.exists({
        _id: product.store._id,
        active: true,
      })),
    404,
    "Product unavailable.",
  );
  res.json(product);
});
router.get("/products/:id/reviews", async (req, res) =>
  res.json(
    await Review.find({
      product: id(req.params.id),
    })
      .populate("user", "name photo")
      .sort("-createdAt")
      .limit(100),
  ),
);
router.get("/media/:id", async (req, res) => {
  const media = await Media.findById(id(req.params.id));
  assert(media, 404, "Image not found.");
  res
    .type(media.contentType)
    .set("Cache-Control", "public, max-age=86400")
    .send(media.data);
});
const managerRouter = Router();
managerRouter.use(auth, roles("manager"), managerStore);
export const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 2 * 1024 * 1024,
    files: 1,
  },
});
export function imageType(buffer) {
  assert(buffer, 400, "Select an image.");
  let type =
    buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255
      ? "image/jpeg"
      : buffer
            .subarray(0, 8)
            .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        ? "image/png"
        : buffer.toString("ascii", 0, 4) === "RIFF" &&
            buffer.toString("ascii", 8, 12) === "WEBP"
          ? "image/webp"
          : null;
  assert(type, 400, "Only JPEG, PNG or WebP images are allowed.");
  return type;
}
const saveImage = async (req, res) => {
  const buffer = req.file?.buffer;
  const type = imageType(buffer);
  const uploadedImage = await Media.create({
    data: buffer,
    contentType: type,
    owner: req.user._id,
  });
  res.status(201).json({
    url: "/api/media/" + uploadedImage._id,
  });
};
const uploadLimit = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30 });
router.post("/media", auth, uploadLimit, upload.single("image"), saveImage);
managerRouter.post("/upload", uploadLimit, upload.single("image"), saveImage);
managerRouter.get("/products", async (req, res) =>
  res.json(
    await populated(
      Product.find({
        store: req.store._id,
        active: true,
      }),
    ).sort("-createdAt"),
  ),
);
managerRouter.get("/store", (req, res) => res.json(req.store));
managerRouter.post("/products", async (req, res) => {
  const productData = productInput.parse(req.body);
  assert(
    await Category.exists({
      _id: productData.category,
    }),
    400,
    "Category not found.",
  );
  const product = await Product.create({
    ...productData,
    store: req.store._id,
  });
  res.status(201).json(product);
});
managerRouter.patch("/products/:id", async (req, res) => {
  const productData = productInput.parse(req.body);
  assert(
    await Category.exists({
      _id: productData.category,
    }),
    400,
    "Category not found.",
  );
  const product = await Product.findOneAndUpdate(
    {
      _id: id(req.params.id),
      store: req.store._id,
      active: true,
    },
    {
      $set: productData,
    },
    {
      new: true,
      runValidators: true,
    },
  );
  assert(product, 404, "Product not found in your store.");
  res.json(product);
});
managerRouter.delete("/products/:id", async (req, res) => {
  const product = await Product.findOneAndUpdate(
    {
      _id: id(req.params.id),
      store: req.store._id,
      active: true,
    },
    {
      $set: {
        active: false,
      },
    },
  );
  assert(product, 404, "Product not found in your store.");
  res.json({
    message: "Product removed.",
  });
});
export { managerRouter as managerCatalog };
export default router;
