import { test } from "node:test";
import assert from "node:assert/strict";
import { calculateTotals, effectivePrice } from "../src/services/checkout.js";
import { escapeRegex, money } from "../src/utils.js";
import { productInput } from "../src/routes/catalog.js";
test("Discount, delivery, multi-store totals and regular prices", () => {
  const groups = calculateTotals(
    [
      {
        items: [
          {
            price: 80,
            quantity: 2,
          },
        ],
      },
      {
        items: [
          {
            price: 50,
            quantity: 1,
          },
        ],
      },
    ],
    10,
  );
  assert.equal(groups[0].total, 204);
  assert.equal(groups[1].total, 105);
  assert.equal(
    groups.reduce((n, x) => n + x.total, 0),
    309,
  );
  assert.equal(
    effectivePrice({
      price: 100,
      salePrice: 0,
    }),
    100,
  );
  assert.equal(
    effectivePrice({
      price: 100,
      salePrice: 80,
    }),
    80,
  );
  assert.equal(money(0.1 + 0.2), 0.3);
});
test("Search is escaped as literal text", () => {
  assert.equal(escapeRegex("a.*(b)"), "a\\.\\*\\(b\\)");
  assert(new RegExp(escapeRegex("a.*(b)")).test("a.*(b)"));
});
test("Product schema rejects invalid discount and negative stock", () => {
  const valid = {
    name: "Fresh fruit",
    description: "Healthy local fruit",
    category: "123456789012345678901234",
    image: "/images/apple.jpg",
    unit: "1 kg",
    price: 100,
    salePrice: 80,
    stock: 10,
  };
  assert(productInput.safeParse(valid).success);
  assert(
    !productInput.safeParse({
      ...valid,
      salePrice: 120,
    }).success,
  );
  assert(
    !productInput.safeParse({
      ...valid,
      stock: -1,
    }).success,
  );
  assert(
    !productInput.safeParse({
      ...valid,
      image: "javascript:alert(1)",
    }).success,
  );
});
