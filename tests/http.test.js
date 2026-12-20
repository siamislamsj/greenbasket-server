import assert from "node:assert/strict";
import { test } from "node:test";
import request from "supertest";
process.env.JWT_SECRET = "unit-http-test-only-secret-at-least-32-chars";
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_CLIENT_ID;
process.env.NODE_ENV = "test";
const { app } = await import("../src/app.js");
test("HTTP health and unknown endpoint", async () => {
  await request(app)
    .get("/api/health")
    .expect(200)
    .expect(({ body }) => {
      if (body.status !== "ok") {
        throw Error("Incorrect health");
      }
    });
  await request(app).get("/api/missing").expect(404);
});
test("readiness returns 503 when no database is connected", async () => {
  const result = await request(app).get("/api/ready").expect(503);
  assert.deepEqual(result.body, { status: "unavailable" });
});

test("Protected APIs reject missing session and invalid origin", async () => {
  await request(app).get("/api/customer/cart").expect(401);
  await request(app).get("/api/admin/users").expect(401);
  await request(app).get("/api/manager/products").expect(401);
  await request(app)
    .post("/api/auth/login")
    .set("Origin", "https://evil.example")
    .send({
      email: "test@example.com",
      password: "Password123!",
    })
    .expect(403);
});
test("Invalid registration and unconfigured external services fail safely", async () => {
  await request(app)
    .post("/api/auth/register")
    .send({
      name: "Test",
      email: "test@example.com",
      password: "weak",
      role: "customer",
    })
    .expect(400);
  await request(app)
    .post("/api/auth/register")
    .send({
      name: "Test",
      email: "test@example.com",
      password: "Password123!",
      role: "admin",
    })
    .expect(400);
  await request(app)
    .post("/api/auth/google")
    .send({
      credential: "a".repeat(30),
    })
    .expect(503);
  await request(app)
    .post("/api/assistant")
    .send({
      message: "Weekly groceries",
    })
    .expect(503);
});
