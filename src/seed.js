import mongoose from "mongoose";
import bcrypt from "bcryptjs";
import { config, validateConfig } from "./config.js";
import { User, Store, Category, Product, Coupon } from "./models.js";
validateConfig();
await mongoose.connect(config.db);
const cats = [
  ["Fresh fruit", "strawberry"],
  ["Vegetables", "broccoli"],
  ["Dairy & eggs", "eggs"],
  ["Meat & fish", "fish"],
  ["Pantry", "rice"],
  ["Bakery", "croissant"],
];
const category = {};
for (const [name, img] of cats)
  category[name] = (
    await Category.findOneAndUpdate(
      {
        name,
      },
      {
        $setOnInsert: {
          name,
          image: "/images/" + img + ".jpg",
        },
      },
      {
        upsert: true,
        new: true,
      },
    )
  )._id;
async function seedUser(role, name, email, password) {
  if (
    !email ||
    !password ||
    password.length < 10 ||
    !/[A-Z]/.test(password) ||
    !/[a-z]/.test(password)
  ) {
    throw new Error(
      "Set " +
        role.toUpperCase() +
        " seed email and strong password (10+ characters, uppercase and lowercase).",
    );
  }
  const existing = await User.findOne({
    email: email.toLowerCase(),
  });
  if (existing) {
    if (existing.role !== role) {
      throw new Error("Seed email belongs to another role.");
    }
    return existing;
  }
  return User.create({
    name,
    email: email.toLowerCase(),
    role,
    password: await bcrypt.hash(password, 12),
  });
}
await seedUser(
  "admin",
  "GreenBasket Admin",
  process.env.SEED_ADMIN_EMAIL,
  process.env.SEED_ADMIN_PASSWORD,
);
const manager = await seedUser(
  "manager",
  "Purbachal Fresh Store",
  process.env.SEED_MANAGER_EMAIL,
  process.env.SEED_MANAGER_PASSWORD,
);
await seedUser(
  "customer",
  "GreenBasket Customer",
  process.env.SEED_CUSTOMER_EMAIL,
  process.env.SEED_CUSTOMER_PASSWORD,
);
const store = await Store.findOneAndUpdate(
  {
    manager: manager._id,
  },
  {
    $setOnInsert: {
      name: "Purbachal Fresh Store",
      manager: manager._id,
      active: true,
    },
  },
  {
    upsert: true,
    new: true,
  },
);
const products = [
  ["Local Tomato", "Vegetables", "tomato", "1 kg", 100, 80, 30],
  ["Sagor Banana (Deshi)", "Fresh fruit", "banana", "1 kg", 60, 0, 40],
  ["Farm Fresh Eggs", "Dairy & eggs", "eggs", "12 pcs", 135, 0, 22],
  ["Pasteurized Milk", "Dairy & eggs", "milk", "1 litre", 120, 110, 16],
  ["Broiler Chicken (Skinless)", "Meat & fish", "chicken", "1 kg", 320, 0, 14],
  ["Sweet Orange", "Fresh fruit", "orange", "1 kg", 200, 175, 30],
  ["Fresh Broccoli", "Vegetables", "broccoli", "500 g", 140, 115, 8],
  ["Butter Croissant", "Bakery", "croissant", "4 pcs", 240, 0, 10],
  ["Strawberries", "Fresh fruit", "strawberry", "250 g", 280, 250, 7],
  ["Fresh Whole Fish", "Meat & fish", "fish", "1 kg", 420, 0, 4],
  ["Premium Rice", "Pantry", "rice", "1 kg", 105, 0, 50],
  ["Bell Pepper", "Vegetables", "pepper", "500 g", 150, 130, 10],
  ["Red Apples", "Fresh fruit", "apple", "1 kg", 240, 220, 12],
  ["Local Potatoes", "Vegetables", "potato", "1 kg", 55, 0, 45],
];
for (const [
  index,
  [name, cat, img, unit, price, salePrice, stock],
] of products.entries())
  await Product.findOneAndUpdate(
    {
      name,
      store: store._id,
    },
    {
      $setOnInsert: {
        name,
        description:
          name +
          " from trusted grocery suppliers. Carefully selected for everyday cooking and shopping. Actual appearance and size may vary.",
        category: category[cat],
        store: store._id,
        image: "/images/" + img + ".jpg",
        unit,
        price,
        salePrice,
        stock,
        featured: index < 5,
        active: true,
      },
    },
    {
      upsert: true,
    },
  );
await Coupon.findOneAndUpdate(
  {
    code: "FRESH10",
  },
  {
    $setOnInsert: {
      code: "FRESH10",
      percent: 10,
      limit: 100,
      expiresAt: new Date(Date.now() + 30 * 86400000),
      active: true,
    },
  },
  {
    upsert: true,
  },
);
console.log(
  "Seed created or preserved existing users, catalog and FRESH10 coupon. No passwords printed.",
);
await mongoose.disconnect();
