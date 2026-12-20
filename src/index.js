import mongoose from "mongoose";
import { config, validateConfig } from "./config.js";
import { app } from "./app.js";
validateConfig();
await mongoose.connect(config.db, {
  serverSelectionTimeoutMS: 10000,
});
console.log("MongoDB connected");
app.listen(config.port, () =>
  console.log(config.brandName + " API listening on " + config.port),
);
