process.env.MONGO_URI = process.env.MONGO_URI || "mongodb://127.0.0.1:27017/test";
process.env.JWT_SECRET = process.env.JWT_SECRET || "test-secret";
process.env.MAX_ROWS = "3";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  normalizeMysql,
  normalizePg,
  serializeValue,
  sqlConnector,
} = require("../utils/dbConnectorClass");
const { connectSchema, querySchema } = require("../middlewares/validationMiddleware");

test.after(() => sqlConnector.closeAll());

test("mysql single SELECT keeps column order and duplicate names", () => {
  const rows = [
    [1, "a", 10],
    [2, "b", 20],
  ];
  const fields = [{ name: "id" }, { name: "name" }, { name: "id" }];
  const [rs] = normalizeMysql(rows, fields);
  assert.equal(rs.type, "rows");
  assert.deepEqual(rs.columns, ["id", "name", "id"]);
  assert.deepEqual(rs.rows, rows);
  assert.equal(rs.truncated, false);
});

test("mysql command result", () => {
  const [rs] = normalizeMysql({ affectedRows: 3, insertId: 0, info: "Rows matched: 3" }, undefined);
  assert.equal(rs.type, "command");
  assert.equal(rs.affectedRows, 3);
});

test("mysql multi statement result", () => {
  const results = [{ affectedRows: 0 }, [[1]], [[2], [3]]];
  const fields = [undefined, [{ name: "x" }], [{ name: "y" }]];
  const sets = normalizeMysql(results, fields);
  assert.equal(sets.length, 3);
  assert.equal(sets[0].type, "command");
  assert.deepEqual(sets[1].columns, ["x"]);
  assert.equal(sets[2].rowCount, 2);
});

test("mysql empty SELECT is still a rows result", () => {
  const [rs] = normalizeMysql([], [{ name: "id" }]);
  assert.equal(rs.type, "rows");
  assert.deepEqual(rs.columns, ["id"]);
  assert.equal(rs.rowCount, 0);
});

test("rows beyond MAX_ROWS are truncated", () => {
  const rows = [[1], [2], [3], [4], [5]];
  const [rs] = normalizeMysql(rows, [{ name: "n" }]);
  assert.equal(rs.rows.length, 3);
  assert.equal(rs.rowCount, 5);
  assert.equal(rs.truncated, true);
});

test("pg single and multi results", () => {
  const single = normalizePg({ command: "SELECT", rowCount: 1, fields: [{ name: "a" }], rows: [[1]] });
  assert.deepEqual(single[0].columns, ["a"]);
  const multi = normalizePg([
    { command: "UPDATE", rowCount: 2, fields: [], rows: [] },
    { command: "SELECT", rowCount: 0, fields: [{ name: "b" }], rows: [] },
  ]);
  assert.equal(multi[0].type, "command");
  assert.equal(multi[0].affectedRows, 2);
  assert.equal(multi[0].command, "UPDATE");
  assert.equal(multi[1].type, "rows");
});

test("cell values are JSON safe", () => {
  assert.equal(serializeValue(10n), "10");
  assert.equal(serializeValue(Buffer.from([0xde, 0xad])), "0xdead");
  assert.equal(serializeValue(null), null);
  assert.equal(serializeValue(new Date("2024-01-02T03:04:05Z")), "2024-01-02T03:04:05.000Z");
  assert.doesNotThrow(() => JSON.stringify([serializeValue(5n)]));
});

test("connect schema: optional password/port, rejects bad input", () => {
  const ok = connectSchema.parse({ dbType: "mysql", host: " db ", user: "root", port: "3307" });
  assert.equal(ok.host, "db");
  assert.equal(ok.port, 3307);
  assert.equal(ok.password, "");
  assert.equal(connectSchema.parse({ dbType: "postgresql", host: "h", user: "u", port: "" }).port, undefined);
  assert.equal(connectSchema.safeParse({ dbType: "mysql", host: "h", user: "u", port: 70000 }).success, false);
  assert.equal(connectSchema.safeParse({ dbType: "oracle", host: "h", user: "u" }).success, false);
});

test("query schema rejects blank queries", () => {
  assert.equal(querySchema.safeParse({ query: "   " }).success, false);
  assert.equal(querySchema.parse({ query: "select 1", database: "" }).database, undefined);
});
