import "dotenv/config";
export const config = {
  port: Number(process.env.PORT || 5000),
  db: process.env.MONGODB_URI,
  jwt: process.env.JWT_SECRET,
  client: (process.env.CLIENT_URL || "http://localhost:5173").replace(
    /\/$/,
    "",
  ),
  server: (process.env.PUBLIC_SERVER_URL || "http://localhost:5000").replace(
    /\/$/,
    "",
  ),
  prod: process.env.NODE_ENV === "production",
  sameSite: process.env.COOKIE_SAME_SITE || "lax",
};
export const validateConfig = () => {
  if (
    !config.db ||
    !config.jwt ||
    config.jwt.length < 32 ||
    config.jwt.startsWith("replace-")
  ) {
    throw new Error(
      "Set MONGODB_URI and a random JWT_SECRET (32+ characters).",
    );
  }
  if (!["lax", "strict", "none"].includes(config.sameSite)) {
    throw new Error("Invalid COOKIE_SAME_SITE");
  }
};
export const cookieOptions = {
  httpOnly: true,
  secure: config.prod || config.sameSite === "none",
  sameSite: config.sameSite,
  path: "/",
};
