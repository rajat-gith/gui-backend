const axios = require("axios");
const config = require("../config");
const { sqlConnector } = require("../utils/dbConnectorClass");

/** Wraps async handlers so thrown errors reach the central error handler. */
const handle = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

const listConnections = handle(async (req, res) => {
  res.json({ success: true, data: sqlConnector.list(req.userId) });
});

const connectDatabase = handle(async (req, res) => {
  const connection = await sqlConnector.connect(req.userId, req.body);
  res.status(201).json({ success: true, data: connection });
});

const disconnectDatabase = handle(async (req, res) => {
  await sqlConnector.disconnect(req.userId, req.params.id);
  res.json({ success: true, data: { id: req.params.id } });
});

const listDatabases = handle(async (req, res) => {
  const data = await sqlConnector.listDatabases(req.userId, req.params.id);
  res.json({ success: true, data });
});

const listTables = handle(async (req, res) => {
  const data = await sqlConnector.listTables(req.userId, req.params.id, req.params.db);
  res.json({ success: true, data });
});

const listColumns = handle(async (req, res) => {
  const { id, db, table } = req.params;
  const data = await sqlConnector.listColumns(req.userId, id, db, table);
  res.json({ success: true, data });
});

const runQuery = handle(async (req, res) => {
  const { query, database } = req.body;
  const data = await sqlConnector.query(req.userId, req.params.id, query, { database });
  res.json({ success: true, data });
});

const generateQuery = handle(async (req, res) => {
  const { naturalQuery, database, table } = req.body;
  const { id } = req.params;

  const connection = sqlConnector.list(req.userId).find((c) => c.id === id);
  if (!connection) {
    return res
      .status(404)
      .json({ success: false, message: "Connection not found, please reconnect." });
  }

  const columns = await sqlConnector.listColumns(req.userId, id, database, table);
  if (columns.length === 0) {
    return res
      .status(404)
      .json({ success: false, message: `Table "${table}" was not found in "${database}".` });
  }

  try {
    const { data } = await axios.post(
      `${config.fastApiUrl}/process-query`,
      {
        natural_query: naturalQuery,
        table_name: table,
        schema_name: database,
        dialect: connection.dbType,
        columns: Object.fromEntries(columns.map((c) => [c.name, c.fullType || c.dataType])),
      },
      { timeout: 30000 }
    );

    if (!data?.sql_query) {
      return res
        .status(502)
        .json({ success: false, message: "The suggestion service returned no query." });
    }

    return res.json({
      success: true,
      data: {
        query: data.sql_query,
        source: data.source || "rules",
        explanation: data.explanation || null,
      },
    });
  } catch (err) {
    if (err.response) {
      const detail = err.response.data?.detail;
      return res.status(err.response.status === 400 ? 400 : 502).json({
        success: false,
        message: typeof detail === "string" ? detail : "Could not generate a query for that question.",
      });
    }
    console.error("Query suggestion service error:", err.message);
    return res.status(503).json({
      success: false,
      message: "The query suggestion service is unavailable. Make sure it is running.",
    });
  }
});

module.exports = {
  listConnections,
  connectDatabase,
  disconnectDatabase,
  listDatabases,
  listTables,
  listColumns,
  runQuery,
  generateQuery,
};
