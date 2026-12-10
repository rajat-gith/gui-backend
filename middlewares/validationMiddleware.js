const { z } = require("zod");

const trimmed = (label, max = 255) =>
  z
    .string({ required_error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .max(max, `${label} is too long`);

const registerSchema = z.object({
  name: trimmed("Name", 100),
  email: z
    .string({ required_error: "Email is required" })
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
  password: z
    .string({ required_error: "Password is required" })
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password is too long"),
});

const loginSchema = z.object({
  email: z
    .string({ required_error: "Email is required" })
    .trim()
    .toLowerCase()
    .email("Please enter a valid email address"),
  password: z.string({ required_error: "Password is required" }).min(1, "Password is required"),
});

const connectSchema = z.object({
  dbType: z.enum(["mysql", "postgresql"], {
    errorMap: () => ({ message: "Database type must be mysql or postgresql" }),
  }),
  host: trimmed("Host"),
  port: z.coerce
    .number({ invalid_type_error: "Port must be a number" })
    .int("Port must be a whole number")
    .min(1, "Port must be between 1 and 65535")
    .max(65535, "Port must be between 1 and 65535")
    .optional()
    .or(z.literal("").transform(() => undefined)),
  user: trimmed("User"),
  // Some local servers allow password-less logins, so this is optional.
  password: z.string().max(1024).optional().default(""),
  database: z
    .string()
    .trim()
    .max(255)
    .optional()
    .transform((v) => v || undefined),
  name: z
    .string()
    .trim()
    .max(100)
    .optional()
    .transform((v) => v || undefined),
  ssl: z.boolean().optional().default(false),
});

const querySchema = z.object({
  query: z
    .string({ required_error: "Query is required" })
    .max(200000, "Query is too long")
    .refine((q) => q.trim().length > 0, "Query is required"),
  database: z
    .string()
    .trim()
    .max(255)
    .optional()
    .nullable()
    .transform((v) => v || undefined),
});

const generateQuerySchema = z.object({
  naturalQuery: trimmed("Question", 2000),
  database: trimmed("Database"),
  table: trimmed("Table"),
});

const formatZodError = (error) =>
  error.errors.map((e) => e.message).join(", ") || "Invalid request";

const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body ?? {});
  if (!result.success) {
    return res
      .status(400)
      .json({ success: false, message: formatZodError(result.error) });
  }
  req.body = result.data;
  return next();
};

module.exports = {
  validate,
  registerSchema,
  loginSchema,
  connectSchema,
  querySchema,
  generateQuerySchema,
};
