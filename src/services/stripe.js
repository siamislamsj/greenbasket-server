import Stripe from "stripe";
import { config } from "../config.js";
import { Payment } from "../models.js";
import { assert } from "../utils.js";
import { releaseBatch, markPaid } from "./checkout.js";
export const stripeClient = () => {
  assert(
    process.env.STRIPE_SECRET_KEY,
    503,
    "Card payments are not configured. Please choose Cash on Delivery.",
  );
  return new Stripe(process.env.STRIPE_SECRET_KEY);
};
export async function startStripe(batch) {
  const stripe = stripeClient();
  const session = await stripe.checkout.sessions.create(
    {
      mode: "payment",
      payment_method_types: ["card"],
      client_reference_id: String(batch._id),
      metadata: {
        batchId: String(batch._id),
      },
      line_items: [
        {
          price_data: {
            currency: "bdt",
            product_data: {
              name: config.brandName + " grocery order",
            },
            unit_amount: Math.round(batch.amount * 100),
          },
          quantity: 1,
        },
      ],
      success_url:
        config.server + "/api/payment/success?session_id={CHECKOUT_SESSION_ID}",
      cancel_url: config.server + "/api/payment/cancel?batch=" + batch._id,
      expires_at: Math.floor(Date.now() / 1000) + 1800,
    },
    {
      idempotencyKey: "greenbasket-" + batch._id,
    },
  );
  await Payment.updateOne(
    {
      _id: batch._id,
    },
    {
      $set: {
        stripeSession: session.id,
        transactionId: session.id,
      },
    },
  );
  return session.url;
}
export async function settle(session) {
  const batchId = session.metadata?.batchId;
  assert(batchId, 400, "Invalid payment reference.");
  const payment = await Payment.findOne({
    _id: batchId,
    stripeSession: session.id,
  });
  assert(payment, 404, "Payment record not found.");
  assert(
    session.currency === "bdt" && session.mode === "payment",
    400,
    "Payment currency or mode mismatch.",
  );
  if (session.payment_status === "paid") {
    await markPaid(payment._id, {
      transactionId: session.id,
      paymentIntent: String(session.payment_intent),
      amount: session.amount_total,
    });
  } else if (session.status === "expired") {
    await releaseBatch(payment._id, "Cancelled");
  }
  return payment._id;
}
export async function cancelStripe(sessionId) {
  const stripe = stripeClient();
  let checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);
  if (checkoutSession.status === "open") {
    try {
      checkoutSession = await stripe.checkout.sessions.expire(sessionId);
    } catch {
      checkoutSession = await stripe.checkout.sessions.retrieve(sessionId);
    }
  }
  await settle(checkoutSession);
  return checkoutSession.payment_status === "paid" ? "success" : "cancel";
}
export const stripeWebhook = async (req, res) => {
  const stripe = stripeClient();
  assert(
    process.env.STRIPE_WEBHOOK_SECRET,
    503,
    "Webhook signing secret missing.",
  );
  let event;
  try {
    event = stripe.webhooks.constructEvent(
      req.body,
      req.headers["stripe-signature"],
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch {
    return res.status(400).send("Invalid webhook signature");
  }
  if (
    [
      "checkout.session.completed",
      "checkout.session.async_payment_succeeded",
      "checkout.session.expired",
    ].includes(event.type)
  ) {
    await settle(event.data.object);
  }
  if (event.type === "checkout.session.async_payment_failed") {
    const payment = await Payment.findOne({
      stripeSession: event.data.object.id,
    });
    if (payment) {
      await releaseBatch(payment._id, "Failed");
    }
  }
  res.json({
    received: true,
  });
};
