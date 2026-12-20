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
  ["Drinks", "orange-juice"],
  ["Snacks", "potato-chips"],
  ["Household Essentials", "soap-bars"],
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
  config.brandName + " Admin",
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
  config.brandName + " Customer",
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
  ["Fresh Carrots", "Vegetables", "carrot", "500 g", 68, 59, 32],
  ["Fresh Cucumbers", "Vegetables", "cucumber", "500 g", 55, 0, 25],
  ["Red Onions", "Vegetables", "red-onion", "1 kg", 95, 85, 40],
  ["Ripe Mangoes", "Fresh fruit", "mango", "1 kg", 230, 210, 25],
  ["Whole Pineapple", "Fresh fruit", "pineapple", "1 pc", 135, 0, 14],
  ["Fresh Pomegranates", "Fresh fruit", "pomegranate", "500 g", 320, 295, 10],
  ["Fresh Lemons", "Fresh fruit", "lemon", "6 pcs", 65, 0, 36],
  ["Whole Wheat Bread", "Bakery", "whole-wheat-bread", "1 loaf", 130, 115, 16],
  ["Rustic Baguette", "Bakery", "baguette", "1 loaf", 155, 0, 12],
  ["Red Lentils (Masoor Dal)", "Pantry", "lentils", "1 kg", 175, 159, 28],
  ["Dried Chickpeas", "Pantry", "chickpeas", "500 g", 110, 0, 18],
  ["Farm Fresh Eggs · Half Dozen", "Dairy & eggs", "eggs", "6 pcs", 73, 0, 24],
  [
    "Pasteurized Milk · Small Pack",
    "Dairy & eggs",
    "milk",
    "500 ml",
    65,
    0,
    25,
  ],
  ["Premium Rice · Family Pack", "Pantry", "rice", "5 kg", 510, 485, 12],
  ["Butter Croissant · Pair", "Bakery", "croissant", "2 pcs", 125, 0, 10],
  ["Local Tomato · Family Pack", "Vegetables", "tomato", "2 kg", 190, 170, 18],
  [
    "Skinless Broiler Chicken · Half Pack",
    "Meat & fish",
    "chicken",
    "500 g",
    175,
    0,
    12,
  ],
  ["Fresh Whole Fish · Family Pack", "Meat & fish", "fish", "2 kg", 810, 0, 8],

  ["Fresh Orange Juice", "Drinks", "orange-juice", "500 ml", 155, 139, 18],
  ["Roasted Coffee Beans", "Drinks", "coffee-beans", "250 g", 560, 0, 13],
  ["Loose Leaf Black Tea", "Drinks", "black-tea", "100 g", 175, 159, 25],
  ["Sea Salt Potato Chips", "Snacks", "potato-chips", "80 g", 85, 0, 30],
  ["Lightly Salted Popcorn", "Snacks", "popcorn", "65 g", 95, 79, 28],
  ["Dark Chocolate Bar", "Snacks", "dark-chocolate", "80 g", 245, 0, 14],
  [
    "Hand Soap Bars",
    "Household Essentials",
    "soap-bars",
    "2 pcs",
    145,
    129,
    22,
  ],
  [
    "Cleaning Sponge Set",
    "Household Essentials",
    "cleaning-sponge",
    "3 pcs",
    95,
    0,
    30,
  ],
  [
    "Lemon Dishwashing Liquid",
    "Household Essentials",
    "dish-soap",
    "500 ml",
    159,
    0,
    20,
  ],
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
          (cat === "Household Essentials"
            ? " for everyday household routines. Illustrative photo; packaging may vary."
            : " from trusted grocery suppliers. Carefully selected for everyday shopping. Actual appearance and size may vary."),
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
