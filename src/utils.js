import mongoose from "mongoose";
import { ZodError } from "zod";
export class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
export const assert = (condition, status, message) => {
  if (!condition) {
    throw new ApiError(status, message);
  }
};
export const id = (value) => {
  assert(mongoose.isValidObjectId(value), 400, "Invalid identifier");
  return value;
};
export const oid = (value) => new mongoose.Types.ObjectId(id(value));
export const escapeRegex = (text) =>
  String(text).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export const sameId = (firstId, secondId) =>
  String(firstId) === String(secondId);
export const money = (amount) => Math.round(amount * 100) / 100;
export const errorHandler = (error, req, res, next) => {
  if (res.headersSent) {
    return next(error);
  }
  if (error instanceof ZodError) {
    return res.status(400).json({
      message: error.issues.map((issue) => issue.message).join("; "),
    });
  }
  if (error.code === 11000) {
    return res.status(409).json({
      message: "This record already exists.",
    });
  }
  if (
    error.name === "CastError" ||
    error.name === "ValidationError" ||
    error.code === "LIMIT_FILE_SIZE"
  ) {
    return res.status(400).json({
      message: "Invalid input or image exceeds limit.",
    });
  }
  if (error.status) {
    return res.status(error.status).json({
      message: error.message,
    });
  }
  console.error(error);
  res.status(500).json({
    message: "Something went wrong on the server.",
  });
};
export const transaction = async (work) => {
  const session = await mongoose.startSession();
  try {
    return await session.withTransaction(() => work(session));
  } finally {
    await session.endSession();
  }
};
