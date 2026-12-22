import express from "express";
import cors from "cors";
import helmet from "helmet";
import morgan from "morgan";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import { config } from "./config/index.js";
import { pool, query } from "./db/pool.js";
import authRouter from "./routes/auth.js";
import productsRouter from "./routes/products.js";
import categoriesRouter from "./routes/categories.js";
import auctionsRouter from "./routes/auctions.js";
import adminRouter from "./routes/admin.js";
import cartRouter from "./routes/cart.js";
import ordersRouter from "./routes/orders.js";
import { aiStatus } from "./ai/providers/index.js";
import assistantRouter from "./routes/assistant.js";
import { loadUser } from "./middleware/auth.js";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler.js";

/** Builds the Express app without listening, so tests can drive it with supertest. */
export function createApp() {
  if (
    config.nodeEnv === "production" &&
    config.sessionSecret === "dev-only-change-me"
  ) {
    throw new Error("SESSION_SECRET must be set in production");
  }
  const app = express();
  const PgSession = connectPgSimple(session);

  app.use(helmet());

  if (config.nodeEnv !== "test")
    app.use(morgan(config.nodeEnv === "production" ? "combined" : "dev"));

  app.use(cors({ origin: config.corsOrigin, credentials: true }));
  app.use(express.json());

  app.use(
    session({
      store: new PgSession({ pool, tableName: "session" }),
      secret: config.sessionSecret,
      resave: false,
      saveUninitialized: false,
      cookie: {
        httpOnly: true,
        sameSite: "lax",
        secure: config.nodeEnv === "production",
        maxAge: 1000 * 60 * 60 * 24,
      },
    }),
  );
  app.use(loadUser);

  app.get("/api/health", async (_req, res) => {
    await query("SELECT 1");
    res.json({ status: "ok", ai: aiStatus() });
  });

  app.use("/api/auth", authRouter);
  app.use("/api/products", productsRouter);
  app.use("/api/categories", categoriesRouter);
  app.use("/api/auctions", auctionsRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/assistant", assistantRouter);
  app.use("/api/cart", cartRouter);
  app.use("/api", ordersRouter);

  app.use(notFoundHandler);

  app.use(errorHandler);

  return app;
}
