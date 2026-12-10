const { EventEmitter } = require("events");
const { randomUUID } = require("crypto");
const mysql = require("mysql2/promise");
const { Pool: PgPool } = require("pg");
const config = require("../config");

class ConnectorError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const PG_SYSTEM_SCHEMAS = ["pg_catalog", "information_schema", "pg_toast"];

/** Make a single cell value safe for JSON and readable in the UI. */
const serializeValue = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "bigint") return value.toString();
  if (Buffer.isBuffer(value)) {
    const preview = value.subarray(0, 64).toString("hex");
    return `0x${preview}${value.length > 64 ? "…" : ""}`;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? String(value) : value.toISOString();
  }
  return value;
};

const buildRowsResult = (columns, rows) => {
  const totalRows = rows.length;
  const truncated = totalRows > config.maxRows;
  const limited = truncated ? rows.slice(0, config.maxRows) : rows;
  return {
    type: "rows",
    columns,
    rows: limited.map((row) => row.map(serializeValue)),
    rowCount: totalRows,
    truncated,
  };
};

const buildCommandResult = ({ affectedRows, insertId, changedRows, command, message }) => ({
  type: "command",
  command: command || null,
  affectedRows: affectedRows ?? 0,
  insertId: insertId || null,
  changedRows: changedRows ?? null,
  message: message || null,
});

/** Normalize the shape mysql2 returns (single or multi statement) into result sets. */
const normalizeMysql = (results, fields) => {
  const one = (res, flds) => {
    if (Array.isArray(res)) {
      const columns = (flds || []).map((f) => f.name);
      return buildRowsResult(columns, res);
    }
    return buildCommandResult({
      affectedRows: res?.affectedRows,
      insertId: res?.insertId,
      changedRows: res?.changedRows,
      message: res?.info,
    });
  };

  const isSingleSelect =
    Array.isArray(results) &&
    Array.isArray(fields) &&
    fields.length > 0 &&
    fields[0] &&
    !Array.isArray(fields[0]) &&
    typeof fields[0].name === "string";

  if (!Array.isArray(results)) return [one(results, null)];
  if (isSingleSelect) return [one(results, fields)];

  // Multiple statements: results[i] / fields[i] line up per statement.
  return results.map((res, i) => one(res, Array.isArray(fields) ? fields[i] : null));
};

/** Normalize pg results (one Result or an array of them for multi statements). */
const normalizePg = (result) => {
  const list = Array.isArray(result) ? result : [result];
  return list.map((res) => {
    if (res.fields && res.fields.length > 0) {
      return buildRowsResult(
        res.fields.map((f) => f.name),
        res.rows || []
      );
    }
    return buildCommandResult({
      affectedRows: res.rowCount,
      command: res.command,
    });
  });
};

const quotePgIdent = (name) => `"${String(name).replace(/"/g, '""')}"`;

class SQLConnector extends EventEmitter {
  constructor() {
    super();
    /** key `${userId}:${id}` -> { meta, pool } */
    this.connections = new Map();

    this.idleSweep = setInterval(
      () => this.closeIdle().catch((e) => console.error("Idle sweep failed:", e.message)),
      Math.min(config.idleConnectionTimeoutMs, 5 * 60 * 1000)
    );
    this.idleSweep.unref();
  }

  key(userId, id) {
    return `${userId}:${id}`;
  }

  publicMeta(meta) {
    const { userId, ...rest } = meta;
    return rest;
  }

  get(userId, id) {
    const entry = this.connections.get(this.key(userId, id));
    if (!entry) {
      throw new ConnectorError(
        "Connection not found. It may have been closed or timed out, please reconnect.",
        404
      );
    }
    entry.meta.lastUsedAt = new Date().toISOString();
    return entry;
  }

  list(userId) {
    return [...this.connections.values()]
      .filter((e) => e.meta.userId === userId)
      .map((e) => this.publicMeta(e.meta));
  }

  listUserIds() {
    return [...new Set([...this.connections.values()].map((e) => e.meta.userId))];
  }

  async connect(userId, { dbType, host, port, user, password, database, name, ssl }) {
    if (this.list(userId).length >= config.maxConnectionsPerUser) {
      throw new ConnectorError(
        `You can have at most ${config.maxConnectionsPerUser} open connections. Disconnect one first.`,
        409
      );
    }

    const id = randomUUID();
    let pool;

    if (dbType === "mysql") {
      pool = mysql.createPool({
        host,
        port: port || 3306,
        user,
        password,
        database,
        connectionLimit: 5,
        multipleStatements: true,
        rowsAsArray: true, // keeps duplicate column names (e.g. JOINs) intact
        dateStrings: true, // avoid silent timezone conversion of DATE/DATETIME
        supportBigNumbers: true,
        bigNumberStrings: true,
        connectTimeout: 10000,
        ssl: ssl ? { rejectUnauthorized: false } : undefined,
      });
      try {
        const conn = await pool.getConnection();
        conn.release();
      } catch (err) {
        await pool.end().catch(() => {});
        throw new ConnectorError(`MySQL connection failed: ${err.message}`);
      }
    } else if (dbType === "postgresql") {
      pool = new PgPool({
        host,
        port: port || 5432,
        user,
        password,
        database: database || "postgres",
        max: 5,
        connectionTimeoutMillis: 10000,
        idleTimeoutMillis: 60000,
        statement_timeout: config.queryTimeoutMs,
        ssl: ssl ? { rejectUnauthorized: false } : undefined,
      });
      // An idle client erroring (e.g. server restart) must not crash the process.
      pool.on("error", (err) => console.error(`PostgreSQL pool error (${id}):`, err.message));
      try {
        const client = await pool.connect();
        client.release();
      } catch (err) {
        await pool.end().catch(() => {});
        const message = /password must be a string/i.test(err.message)
          ? "the server requires a password"
          : err.message;
        throw new ConnectorError(`PostgreSQL connection failed: ${message}`);
      }
    } else {
      throw new ConnectorError("Unsupported database type");
    }

    const now = new Date().toISOString();
    const meta = {
      id,
      userId,
      name: name || `${user}@${host}`,
      dbType,
      host,
      port: port || (dbType === "mysql" ? 3306 : 5432),
      user,
      database: database || (dbType === "postgresql" ? "postgres" : null),
      createdAt: now,
      lastUsedAt: now,
    };

    this.connections.set(this.key(userId, id), { meta, pool });
    this.emit("change", userId);
    return this.publicMeta(meta);
  }

  async disconnect(userId, id) {
    const entry = this.get(userId, id);
    this.connections.delete(this.key(userId, id));
    try {
      await entry.pool.end();
    } finally {
      this.emit("change", userId);
    }
  }

  async disconnectAllForUser(userId) {
    const ids = this.list(userId).map((c) => c.id);
    await Promise.allSettled(ids.map((id) => this.disconnect(userId, id)));
  }

  /**
   * Run user SQL. `database` selects the MySQL database / PostgreSQL schema
   * to run against, without the caller having to prepend `USE ...;`.
   */
  async query(userId, id, sql, { database } = {}) {
    const { meta, pool } = this.get(userId, id);
    const started = Date.now();

    try {
      let resultSets;
      if (meta.dbType === "mysql") {
        const conn = await pool.getConnection();
        try {
          if (database) await conn.query("USE ??", [database]);
          const [results, fields] = await conn.query({
            sql,
            timeout: config.queryTimeoutMs,
          });
          resultSets = normalizeMysql(results, fields);
        } finally {
          conn.release();
        }
      } else {
        const client = await pool.connect();
        try {
          if (database) {
            await client.query(`SET search_path TO ${quotePgIdent(database)}, public`);
          }
          const result = await client.query({ text: sql, rowMode: "array" });
          resultSets = normalizePg(result);
        } finally {
          if (database) await client.query("RESET search_path").catch(() => {});
          client.release();
        }
      }
      return { resultSets, durationMs: Date.now() - started };
    } catch (err) {
      if (err instanceof ConnectorError) throw err;
      throw new ConnectorError(err.sqlMessage || err.message || "Query failed");
    }
  }

  /** Internal metadata query with bound parameters; returns rows as objects. */
  async metaQuery(entry, mysqlSql, pgSql, params = []) {
    const { meta, pool } = entry;
    try {
      if (meta.dbType === "mysql") {
        const [rows, fields] = await pool.query({ sql: mysqlSql, rowsAsArray: true }, params);
        const names = fields.map((f) => f.name);
        return rows.map((r) => Object.fromEntries(names.map((n, i) => [n, serializeValue(r[i])])));
      }
      const { rows } = await pool.query(pgSql, params);
      return rows;
    } catch (err) {
      throw new ConnectorError(err.message || "Failed to read database metadata");
    }
  }

  async listDatabases(userId, id) {
    const entry = this.get(userId, id);
    const rows = await this.metaQuery(
      entry,
      "SELECT schema_name AS name FROM information_schema.schemata ORDER BY schema_name",
      `SELECT schema_name AS name FROM information_schema.schemata
        WHERE schema_name <> ALL($1) AND schema_name NOT LIKE 'pg_temp%' AND schema_name NOT LIKE 'pg_toast%'
        ORDER BY schema_name`,
      entry.meta.dbType === "mysql" ? [] : [PG_SYSTEM_SCHEMAS]
    );
    return rows.map((r) => r.name);
  }

  async listTables(userId, id, database) {
    const entry = this.get(userId, id);
    const rows = await this.metaQuery(
      entry,
      `SELECT table_name AS name, table_type AS type FROM information_schema.tables
        WHERE table_schema = ? ORDER BY table_name`,
      `SELECT table_name AS name, table_type AS type FROM information_schema.tables
        WHERE table_schema = $1 ORDER BY table_name`,
      [database]
    );
    return rows.map((r) => ({
      name: r.name,
      type: /view/i.test(r.type || "") ? "view" : "table",
    }));
  }

  async listColumns(userId, id, database, table) {
    const entry = this.get(userId, id);
    const rows = await this.metaQuery(
      entry,
      `SELECT column_name AS name, data_type AS dataType, column_type AS fullType,
              is_nullable AS nullable, column_key AS columnKey
         FROM information_schema.columns
        WHERE table_schema = ? AND table_name = ?
        ORDER BY ordinal_position`,
      `SELECT c.column_name AS name, c.data_type AS "dataType", c.udt_name AS "fullType",
              c.is_nullable AS nullable,
              CASE WHEN EXISTS (
                SELECT 1 FROM information_schema.table_constraints tc
                  JOIN information_schema.key_column_usage k
                    ON tc.constraint_name = k.constraint_name AND tc.table_schema = k.table_schema
                 WHERE tc.constraint_type = 'PRIMARY KEY' AND tc.table_schema = c.table_schema
                   AND tc.table_name = c.table_name AND k.column_name = c.column_name
              ) THEN 'PRI' ELSE '' END AS "columnKey"
         FROM information_schema.columns c
        WHERE c.table_schema = $1 AND c.table_name = $2
        ORDER BY c.ordinal_position`,
      [database, table]
    );
    return rows.map((r) => ({
      name: r.name,
      dataType: r.dataType,
      fullType: r.fullType || r.dataType,
      nullable: r.nullable === "YES",
      primaryKey: r.columnKey === "PRI",
    }));
  }

  /** Lightweight liveness probe used by the WebSocket health monitor. */
  async ping(userId, id) {
    const entry = this.connections.get(this.key(userId, id));
    if (!entry) return { id, status: "closed" };
    const started = Date.now();
    try {
      await entry.pool.query("SELECT 1");
      return { id, status: "connected", latencyMs: Date.now() - started };
    } catch (err) {
      return { id, status: "error", error: err.message };
    }
  }

  async closeIdle() {
    const cutoff = Date.now() - config.idleConnectionTimeoutMs;
    const stale = [...this.connections.values()].filter(
      (e) => new Date(e.meta.lastUsedAt).getTime() < cutoff
    );
    for (const { meta } of stale) {
      console.log(`Closing idle connection ${meta.id} (${meta.name})`);
      await this.disconnect(meta.userId, meta.id).catch(() => {});
    }
  }

  async closeAll() {
    clearInterval(this.idleSweep);
    await Promise.allSettled([...this.connections.values()].map((e) => e.pool.end()));
    this.connections.clear();
  }
}

// A single shared instance for the whole process.
const sqlConnector = new SQLConnector();

module.exports = {
  sqlConnector,
  SQLConnector,
  ConnectorError,
  // exported for tests
  normalizeMysql,
  normalizePg,
  serializeValue,
};
