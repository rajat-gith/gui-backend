const express = require("express");
const {
  listConnections,
  connectDatabase,
  disconnectDatabase,
  listDatabases,
  listTables,
  listColumns,
  runQuery,
  generateQuery,
} = require("../controllers/queryController");
const { requireAuth } = require("../middlewares/auth");
const {
  validate,
  connectSchema,
  querySchema,
  generateQuerySchema,
} = require("../middlewares/validationMiddleware");

const router = express.Router();

router.use(requireAuth);

router.get("/", listConnections);
router.post("/", validate(connectSchema), connectDatabase);
router.delete("/:id", disconnectDatabase);

router.get("/:id/databases", listDatabases);
router.get("/:id/databases/:db/tables", listTables);
router.get("/:id/databases/:db/tables/:table/columns", listColumns);

router.post("/:id/query", validate(querySchema), runQuery);
router.post("/:id/generate-query", validate(generateQuerySchema), generateQuery);

module.exports = router;
