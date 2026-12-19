import mongoose from "mongoose";
import { ZodError } from "zod";
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const assert = (ok, status, message) => {
  if (!ok) throw new ApiError(status, message);
};
export const id = (value) => {
  assert(mongoose.isValidObjectId(value), 400, "Invalid identifier");
  return value;
};
export const oid = (value) => new mongoose.Types.ObjectId(id(value));
export const escapeRegex = (s) =>
  String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const sameId = (a, b) => String(a) === String(b);
export const money = (n) => Math.round(n * 100) / 100;
export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err instanceof ZodError)
    return res
      .status(400)
      .json({ message: err.issues.map((x) => x.message).join("; ") });
  if (err.code === 11000)
    return res.status(409).json({ message: "This record already exists." });
  if (
    err.name === "CastError" ||
    err.name === "ValidationError" ||
    err.code === "LIMIT_FILE_SIZE"
  )
    return res
      .status(400)
      .json({ message: "Invalid input or image exceeds limit." });
  if (err.status) return res.status(err.status).json({ message: err.message });
  console.error(err);
  res.status(500).json({ message: "Something went wrong on the server." });
};
export const transaction = async (fn) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => fn(session));
  } finally {
    await session.endSession();
  }
};
