const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");
const swaggerUi = require("swagger-ui-express");
const YAML = require("yamljs");
const path = require("path");

const routes = require("./routes");
const smartLinkController = require("./controllers/smartLink.controller");
const { publicClickLimiter } = require("./middleware/publicRateLimit");
const { errorHandler, notFoundHandler } = require("./middleware/errorHandler");

const app = express();

// Trust first proxy hop (e.g., Cloud Run / reverse proxy) so express-rate-limit
// uses the client's real IP from X-Forwarded-For instead of the load balancer IP.
app.set("trust proxy", 1);

app.use(helmet());
app.use(
  cors({
    origin: process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(",").map((o) => o.trim())
      : true,
    credentials: true,
  })
);
// Posts carry their images as data URLs until media moves to object storage
// (Icebox FW01): room for 4 generated images (1.5 MB each, ~2 MB as base64).
app.use(express.json({ limit: "10mb" }));
app.use(express.urlencoded({ extended: true }));
app.use(morgan(process.env.NODE_ENV === "production" ? "combined" : "dev"));

app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", service: "steadypost-backend", timestamp: new Date().toISOString() });
});

// OpenAPI docs (served from ../../docs/openapi.yaml)
try {
  const openapiPath = path.join(__dirname, "../../docs/openapi.yaml");
  const openapiDocument = YAML.load(openapiPath);
  app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openapiDocument));
} catch (err) {
  // OpenAPI spec optional at boot; log and continue.
  // eslint-disable-next-line no-console
  console.warn("OpenAPI spec not loaded:", err.message);
}

// Short smart-link redirect (F25): tracks click and redirects to the post landing page.
app.get("/l/:slug", publicClickLimiter, smartLinkController.redirectShortLink);

app.use("/api/v1", routes);

app.use(notFoundHandler);
app.use(errorHandler);

module.exports = app;
