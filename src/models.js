import mongoose from "mongoose";
const { Schema, model } = mongoose;
const ref = (name) => ({
  type: Schema.Types.ObjectId,
  ref: name,
  required: true,
});
const opts = {
  timestamps: true,
};
const userSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
    },
    email: {
      type: String,
      unique: true,
      required: true,
      lowercase: true,
    },
    photo: {
      type: String,
      default: "",
    },
    password: {
      type: String,
      select: false,
    },
    googleId: {
      type: String,
      select: false,
    },
    role: {
      type: String,
      enum: ["customer", "manager", "admin"],
      default: "customer",
    },
    active: {
      type: Boolean,
      default: true,
    },
    canViewCustomerContact: {
      type: Boolean,
      default: false,
    },
    tokenVersion: {
      type: Number,
      default: 0,
      select: false,
    },
    resetHash: {
      type: String,
      select: false,
    },
    resetExpires: {
      type: Date,
      select: false,
    },
  },
  opts,
);
export const User = model("User", userSchema);
export const Store = model(
  "Store",
  new Schema(
    {
      name: {
        type: String,
        required: true,
      },
      manager: {
        ...ref("User"),
        unique: true,
      },
      active: {
        type: Boolean,
        default: true,
      },
    },
    opts,
  ),
);
export const Category = model(
  "Category",
  new Schema(
    {
      name: {
        type: String,
        unique: true,
        required: true,
      },
      image: {
        type: String,
        default: "",
      },
    },
    opts,
  ),
);
const productSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    category: ref("Category"),
    store: ref("Store"),
    image: {
      type: String,
      required: true,
    },
    unit: {
      type: String,
      required: true,
    },
    price: {
      type: Number,
      min: 0.01,
      required: true,
    },
    salePrice: {
      type: Number,
      min: 0,
      default: 0,
    },
    stock: {
      type: Number,
      min: 0,
      required: true,
    },
    featured: {
      type: Boolean,
      default: false,
    },
    active: {
      type: Boolean,
      default: true,
    },
    rating: {
      type: Number,
      default: 0,
    },
    reviewCount: {
      type: Number,
      default: 0,
    },
  },
  opts,
);
productSchema.index({
  store: 1,
  active: 1,
});
productSchema.index({
  category: 1,
  active: 1,
});
export const Product = model("Product", productSchema);
const cartSchema = new Schema(
  {
    user: ref("User"),
    product: ref("Product"),
    quantity: {
      type: Number,
      min: 1,
      required: true,
    },
  },
  opts,
);
cartSchema.index(
  {
    user: 1,
    product: 1,
  },
  {
    unique: true,
  },
);
export const Cart = model("Cart", cartSchema);
const wishSchema = new Schema(
  {
    user: ref("User"),
    product: ref("Product"),
  },
  opts,
);
wishSchema.index(
  {
    user: 1,
    product: 1,
  },
  {
    unique: true,
  },
);
export const Wishlist = model("Wishlist", wishSchema);
export const Coupon = model(
  "Coupon",
  new Schema(
    {
      code: {
        type: String,
        unique: true,
        required: true,
        uppercase: true,
      },
      percent: {
        type: Number,
        min: 1,
        max: 90,
        required: true,
      },
      expiresAt: {
        type: Date,
        required: true,
      },
      limit: {
        type: Number,
        min: 1,
        required: true,
      },
      used: {
        type: Number,
        default: 0,
      },
      active: {
        type: Boolean,
        default: true,
      },
    },
    opts,
  ),
);
const line = new Schema(
  {
    product: ref("Product"),
    name: String,
    image: String,
    unit: String,
    quantity: Number,
    price: Number,
  },
  {
    _id: false,
  },
);
export const statuses = [
  "Pending",
  "Confirmed",
  "Processing",
  "Ready for Delivery",
  "Out for Delivery",
  "Delivered",
  "Cancelled",
];
export const Order = model(
  "Order",
  new Schema(
    {
      number: {
        type: String,
        unique: true,
        required: true,
      },
      batch: {
        type: Schema.Types.ObjectId,
        ref: "Payment",
        required: true,
      },
      customer: ref("User"),
      store: ref("Store"),
      storeName: String,
      delivery: {
        name: String,
        phone: String,
        address: String,
        region: { type: String, enum: ["dhaka", "outside-dhaka"] },
      },
      tracking: [{
        _id: false,
        status: { type: String, enum: statuses },
        fromStatus: { type: String, enum: statuses },
        at: Date,
        note: { type: String, trim: true, maxlength: 500 },
        actorRole: { type: String, enum: ["admin", "manager"] },
      }],
      receivedAt: Date,
      receiptComment: { type: String, trim: true, maxlength: 500 },
      items: [line],
      subtotal: Number,
      discount: Number,
      deliveryFee: Number,
      total: Number,
      method: {
        type: String,
        enum: ["COD", "Stripe"],
      },
      paymentStatus: {
        type: String,
        enum: ["Unpaid", "Paid", "Refunded"],
        default: "Unpaid",
      },
      status: {
        type: String,
        enum: statuses,
        default: "Pending",
      },
      paidAt: Date,
      cancelledAt: Date,
      cancelLock: {
        type: Boolean,
        default: false,
      },
      refundId: String,
    },
    opts,
  ),
);
export const Payment = model(
  "Payment",
  new Schema(
    {
      customer: ref("User"),
      orders: [
        {
          type: Schema.Types.ObjectId,
          ref: "Order",
        },
      ],
      amount: Number,
      method: {
        type: String,
        enum: ["COD", "Stripe"],
      },
      status: {
        type: String,
        enum: ["Unpaid", "Paid", "Failed", "Cancelled", "Refunded"],
        default: "Unpaid",
      },
      transactionId: {
        type: String,
        default: "",
      },
      stripeSession: String,
      paymentIntent: String,
      refundedAmount: {
        type: Number,
        default: 0,
      },
      paidAt: Date,
      coupon: {
        type: Schema.Types.ObjectId,
        ref: "Coupon",
      },
      couponReleased: {
        type: Boolean,
        default: false,
      },
      cartLines: [
        {
          product: ref("Product"),
          quantity: Number,
        },
      ],
    },
    opts,
  ),
);
const reviewSchema = new Schema(
  {
    user: ref("User"),
    product: ref("Product"),
    rating: {
      type: Number,
      min: 1,
      max: 5,
      required: true,
    },
    comment: {
      type: String,
      maxlength: 1000,
      required: true,
    },
  },
  opts,
);
reviewSchema.index(
  {
    user: 1,
    product: 1,
  },
  {
    unique: true,
  },
);
export const Review = model("Review", reviewSchema);
export const Media = model(
  "Media",
  new Schema(
    {
      data: Buffer,
      contentType: String,
      owner: ref("User"),
    },
    opts,
  ),
);
