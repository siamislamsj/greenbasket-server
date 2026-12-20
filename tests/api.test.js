import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import request from "supertest";
import bcrypt from "bcryptjs";
process.env.JWT_SECRET = "integration-only-test-secret-at-least-32-characters";
process.env.NODE_ENV = "test";
const { app } = await import("../src/app.js");
const { User, Store, Category, Product, Order, Payment, Coupon } = await import(
  "../src/models.js"
);
const { calculateTotals } = await import("../src/services/checkout.js");
let db;
let category;
let product;
let otherProduct;
let manager;
let manager2;
let customer;
let admin;
let other;
const password = "Password123!";
before(
  async () => {
    if (process.env.TEST_MONGODB_URI) {
      await mongoose.connect(process.env.TEST_MONGODB_URI, {
        dbName: "greenbasket_test_" + Date.now(),
      });
    } else {
      db = await MongoMemoryReplSet.create({
        replSet: {
          count: 1,
          storageEngine: "wiredTiger",
          args: ["--nounixsocket"],
        },
      });
      await mongoose.connect(db.getUri());
    }
    await Promise.all([
      User.init(),
      Store.init(),
      Category.init(),
      Product.init(),
      Coupon.init(),
      Order.init(),
      Payment.init(),
    ]);
    category = await Category.create({
      name: "Fresh fruit",
      image: "/images/apple.jpg",
    });
    await User.create({
      name: "Admin",
      email: "admin@test.example",
      role: "admin",
      password: await bcrypt.hash(password, 8),
    });
    manager = request.agent(app);
    manager2 = request.agent(app);
    customer = request.agent(app);
    admin = request.agent(app);
    other = request.agent(app);
    for (const [agent, name, email, role] of [
      [manager, "First Store", "m@test.example", "manager"],
      [manager2, "Second Store", "m2@test.example", "manager"],
      [customer, "Customer", "c@test.example", "customer"],
      [other, "Other Customer", "c2@test.example", "customer"],
    ]) {
      await agent
        .post("/api/auth/register")
        .send({
          name,
          email,
          password,
          role,
          storeName: name,
        })
        .expect(201);
      const res = await agent
        .post("/api/auth/login")
        .send({
          email,
          password,
        })
        .expect(200);
      assert.match(res.headers["set-cookie"][0], /HttpOnly/);
    }
    await admin
      .post("/api/auth/login")
      .send({
        email: "admin@test.example",
        password,
      })
      .expect(200);
    const data = {
      name: "Red Apple",
      description: "Fresh local red apple",
      category: String(category._id),
      image: "/images/apple.jpg",
      unit: "1 kg",
      price: 100,
      salePrice: 80,
      stock: 10,
      featured: true,
    };
    product = (
      await manager.post("/api/manager/products").send(data).expect(201)
    ).body;
    otherProduct = (
      await manager2
        .post("/api/manager/products")
        .send({
          ...data,
          name: "Banana",
          price: 50,
          salePrice: 0,
          stock: 20,
        })
        .expect(201)
    ).body;
  },
  {
    timeout: 180000,
  },
);
after(async () => {
  if (
    process.env.TEST_MONGODB_URI &&
    mongoose.connection.readyState === 1 &&
    mongoose.connection.name.startsWith("greenbasket_test_")
  ) {
    await mongoose.connection.dropDatabase();
  }
  await mongoose.disconnect();
  if (db) {
    await db.stop();
  }
});
test("money calculation and per-store delivery", () => {
  const g = calculateTotals(
    [
      {
        items: [
          {
            price: 80,
            quantity: 2,
          },
        ],
      },
    ],
    10,
  )[0];
  assert.equal(g.total, 204);
  assert.equal(g.discount, 16);
});
test("health, unauthenticated, role boundary, profile/session refresh and valid origin", async () => {
  await request(app).get("/api/health").expect(200);
  const ready = await request(app).get("/api/ready").expect(200);
  assert.deepEqual(ready.body, { status: "ready" });
  await request(app).get("/api/customer/cart").expect(401);
  await customer.get("/api/admin/users").expect(403);
  await manager.get("/api/customer/cart").expect(403);
  await customer.get("/api/auth/me").expect(200);
  await customer
    .patch("/api/auth/profile")
    .set("Origin", "https://evil.example")
    .send({
      name: "Bad",
      photo: "",
    })
    .expect(403);
  await request(app)
    .post("/api/auth/register")
    .send({
      name: "Bad",
      email: "bad@test.example",
      password: "weak",
      role: "customer",
    })
    .expect(400);
  await request(app)
    .post("/api/auth/register")
    .send({
      name: "Bad",
      email: "bad@test.example",
      password,
      role: "admin",
    })
    .expect(400);
});
test("search, pagination and store-scoped inventory", async () => {
  const item = await request(app)
    .get("/api/products")
    .query({
      search: "Apple",
      limit: 1,
      available: "true",
      min: 70,
      max: 90,
    })
    .expect(200);
  assert.equal(item.body.total, 1);
  assert.equal(item.body.items[0].name, "Red Apple");
  const res = await request(app)
    .get("/api/products")
    .query({
      category: String(category._id),
      page: 1,
      limit: 1,
    })
    .expect(200);
  assert.equal(res.body.total, 2);
  assert.equal(res.body.pages, 2);
  await manager2.delete("/api/manager/products/" + product._id).expect(404);
  const m = await manager.get("/api/manager/products").expect(200);
  assert.equal(m.body.length, 1);
});
test("wishlist, shopping cart, discount and atomic COD checkout", async () => {
  await customer
    .post("/api/customer/wishlist/" + product._id)
    .send({})
    .expect(200);
  assert.equal(
    (await customer.get("/api/customer/wishlist").expect(200)).body.length,
    1,
  );
  await customer
    .post("/api/customer/cart")
    .send({
      productId: product._id,
      quantity: 2,
    })
    .expect(200);
  await customer
    .post("/api/customer/cart")
    .send({
      productId: product._id,
      quantity: 99,
    })
    .expect(400);
  await customer
    .post("/api/customer/cart")
    .send({
      productId: otherProduct._id,
      quantity: 1,
    })
    .expect(200);
  await customer
    .post("/api/customer/products/" + product._id + "/reviews")
    .send({
      rating: 5,
      comment: "great",
    })
    .expect(403);
  await admin
    .post("/api/admin/coupons")
    .send({
      code: "TEST10",
      percent: 10,
      expiresAt: new Date(Date.now() + 86400000),
      limit: 1,
    })
    .expect(201);
  const quote = await customer
    .post("/api/customer/checkout/quote")
    .send({
      coupon: "TEST10",
    })
    .expect(200);
  assert.equal(quote.body.subtotal, 210);
  assert.equal(quote.body.discount, 21);
  assert.equal(quote.body.deliveryFee, 120);
  assert.equal(quote.body.total, 309);
  await customer
    .post("/api/customer/checkout")
    .send({
      delivery: {
        name: "Buyer",
        phone: "01700000000",
        address: "Dhaka, Bangladesh",
      },
      method: "COD",
      coupon: "TEST10",
      total: 1,
    })
    .expect(201);
  assert.equal(
    (await customer.get("/api/customer/cart").expect(200)).body.length,
    0,
  );
  assert.equal((await Product.findById(product._id)).stock, 8);
  assert.equal(
    (
      await Coupon.findOne({
        code: "TEST10",
      })
    ).used,
    1,
  );
  const orders = (await customer.get("/api/customer/orders").expect(200)).body;
  assert.equal(orders.length, 2);
  const receiptPath = "/api/customer/orders/" + orders[0]._id + "/receipt";
  const receipt = await customer.get(receiptPath).expect(200);
  assert.equal(receipt.body.number, orders[0].number);
  assert.equal(receipt.body.paymentStatus, "Unpaid");
  assert.equal(receipt.headers["cache-control"], "private, no-store");
  assert.equal(receipt.body.refundId, undefined);
  assert.equal(receipt.body.customer, undefined);
  await other.get(receiptPath).expect(404);
  await manager.get(receiptPath).expect(403);
  await request(app).get(receiptPath).expect(401);

  assert.equal(
    orders.reduce((sum, o) => sum + o.total, 0),
    309,
  );
  await other
    .patch("/api/customer/orders/" + orders[0]._id + "/cancel")
    .send({})
    .expect(404);
  const order = orders.find((o) => o.items[0].product === product._id);
  const account = (
    await admin.get("/api/admin/users?role=manager").expect(200)
  ).body.find((user) => user.email === "m@test.example");
  assert.equal(account.canViewCustomerContact, false);
  const contactPath = "/api/admin/managers/" + account._id + "/contact-access";
  const readManagerOrder = async () => {
    const result = await manager.get("/api/manager/orders").expect(200);
    assert.equal(result.headers["cache-control"], "private, no-store");
    return result.body.find((entry) => entry._id === order._id);
  };
  const defaultView = await readManagerOrder();
  assert.equal(defaultView.delivery.name, undefined);
  assert.equal(defaultView.delivery.phone, undefined);
  assert.equal(defaultView.delivery.address, "Dhaka, Bangladesh");
  assert.equal(defaultView.customer, undefined);
  await manager
    .patch(contactPath)
    .send({ canViewCustomerContact: true })
    .expect(403);
  await admin
    .patch(contactPath)
    .send({ canViewCustomerContact: "true" })
    .expect(400);
  await admin
    .patch(contactPath)
    .send({ canViewCustomerContact: true })
    .expect(200);
  const grantedView = await readManagerOrder();
  assert.equal(grantedView.delivery.name, "Buyer");
  assert.equal(grantedView.delivery.phone, "01700000000");
  assert.equal(grantedView.customer, undefined);
  const otherStore = await manager2.get("/api/manager/orders").expect(200);
  assert.equal(
    otherStore.body.some((entry) => entry._id === order._id),
    false,
  );
  const changed = await manager
    .patch("/api/manager/orders/" + order._id + "/status")
    .send({ status: "Confirmed" })
    .expect(200);
  assert.equal(changed.body.delivery.phone, "01700000000");
  await admin
    .patch(contactPath)
    .send({ canViewCustomerContact: false })
    .expect(200);
  const revokedView = await readManagerOrder();
  assert.equal(revokedView.delivery.name, undefined);
  assert.equal(revokedView.delivery.phone, undefined);
  const redactedUpdate = await manager
    .patch("/api/manager/orders/" + order._id + "/status")
    .send({ status: "Processing" })
    .expect(200);
  assert.equal(redactedUpdate.body.delivery.name, undefined);
  assert.equal(redactedUpdate.body.delivery.phone, undefined);
  assert.equal(redactedUpdate.headers["cache-control"], "private, no-store");

  await manager2
    .patch("/api/manager/orders/" + order._id + "/status")
    .send({
      status: "Confirmed",
    })
    .expect(404);
  await manager
    .patch("/api/manager/orders/" + order._id + "/status")
    .send({
      status: "Delivered",
    })
    .expect(409);
  for (const status of ["Ready for Delivery", "Out for Delivery", "Delivered"])
    await manager
      .patch("/api/manager/orders/" + order._id + "/status")
      .send({
        status,
      })
      .expect(200);
  await customer
    .post("/api/customer/products/" + product._id + "/reviews")
    .send({
      rating: 5,
      comment: "Fresh and good quality",
    })
    .expect(201);
  assert.equal((await Product.findById(product._id)).rating, 5);
  const remaining = orders.find((o) => o._id !== order._id);
  await customer
    .patch("/api/customer/orders/" + remaining._id + "/cancel")
    .send({})
    .expect(200);
  assert.equal((await Product.findById(otherProduct._id)).stock, 20);
  const overview = await admin.get("/api/analytics/admin").expect(200);
  assert.equal(overview.body.stats.orders, 2);
  assert.equal(overview.body.stats.delivered, 1);
  const m = await manager.get("/api/analytics/manager").expect(200);
  assert.equal(m.body.stats.orders, 1);
  const c = await customer.get("/api/analytics/customer").expect(200);
  assert.equal(c.body.stats.cancelled, 1);
});
test("deactivation is enforced on existing JWT and public catalog", async () => {
  const m = (
    await admin.get("/api/admin/users?role=manager").expect(200)
  ).body.find((u) => u.email === "m2@test.example");
  await admin
    .patch("/api/admin/users/" + m._id)
    .send({
      active: false,
    })
    .expect(200);
  await manager2.get("/api/manager/products").expect(401);
  await request(app)
    .get("/api/products/" + otherProduct._id)
    .expect(404);
});
test("external service configuration does not fake success", async () => {
  await request(app)
    .post("/api/assistant")
    .send({
      message: "What groceries should I buy?",
    })
    .expect(503);
  await request(app)
    .post("/api/auth/google")
    .send({
      credential: "a".repeat(30),
    })
    .expect(503);
});
