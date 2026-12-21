import express from "express";
import mongoose from "mongoose";
import { app } from "./src/app.js";
import { config, validateConfig } from "./src/config.js";

validateConfig();

const vercelApp = express();
let connection;

vercelApp.use(async (req, res, next) => {
  try {
    if (mongoose.connection.readyState !== 1) {
      connection ??= mongoose.connect(config.db, {
        serverSelectionTimeoutMS: 10000,
      }).finally(() => {
        connection = undefined;
      });
      await connection;
    }
  } catch (error) {
    console.error("MongoDB connection failed:", error.name);
    return res.status(503).json({ message: "Database unavailable" });
  }

  next();
});

vercelApp.use(app);

export default vercelApp;