const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { readJsonFile, writeJsonFile } = require("./auth-utils");

function copy(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function isoDate(value) {
  return value instanceof Date ? value.toISOString().slice(0, 10) : String(value).slice(0, 10);
}

function isoTimestamp(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function publicUser(user) {
  return {
    id: user.id,
    fullName: user.fullName,
    username: user.username,
    role: user.role,
    active: user.active,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt
  };
}

function auditEntry(actor, action, entityType, recordId, previousValue, newValue) {
  return {
    id: randomUUID(),
    actorId: actor?.id || null,
    actorName: actor?.fullName || actor?.username || "Sistema",
    action,
    entityType,
    recordId: String(recordId),
    previousValue: copy(previousValue),
    newValue: copy(newValue),
    createdAt: new Date().toISOString()
  };
}

function mapUser(row) {
  return {
    id: row.id,
    fullName: row.full_name,
    username: row.username,
    passwordHash: row.password_hash,
    role: row.role,
    active: row.active,
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at)
  };
}

function mapTrip(row) {
  const remitoPhoto = row.remito_photo_data || row.photo_data || "";
  const customsExitPhoto = row.customs_exit_photo_data || "";
  return {
    id: Number(row.id),
    date: isoDate(row.trip_date),
    driverId: row.driver_id,
    driverName: row.driver_name,
    client: row.client,
    dispatchNumber: row.dispatch_number || "",
    origin: row.origin,
    destination: row.destination,
    remito: row.remito,
    packageCount: row.package_count == null ? null : Number(row.package_count),
    weightKg: row.weight_kg == null ? null : Number(row.weight_kg),
    emptyReturn: Boolean(row.empty_return),
    notes: row.notes,
    status: row.status,
    invoiceAmount: row.invoice_amount == null ? null : Number(row.invoice_amount),
    invoiceDate: row.invoice_date ? isoDate(row.invoice_date) : "",
    adminNotes: row.admin_notes,
    remitoPhoto,
    customsExitPhoto,
    hasRemitoPhoto: row.has_remito_photo === undefined ? Boolean(remitoPhoto) : row.has_remito_photo,
    hasCustomsExitPhoto: row.has_customs_exit_photo === undefined ? Boolean(customsExitPhoto) : row.has_customs_exit_photo,
    createdAt: isoTimestamp(row.created_at),
    modifiedAt: isoTimestamp(row.modified_at),
    createdBy: row.created_by,
    modifiedBy: row.modified_by
  };
}

function tripSummary(trip) {
  const { photo, remitoPhoto, customsExitPhoto, ...summary } = trip;
  return {
    ...summary,
    hasRemitoPhoto: Boolean(remitoPhoto || trip.hasRemitoPhoto || photo),
    hasCustomsExitPhoto: Boolean(customsExitPhoto || trip.hasCustomsExitPhoto)
  };
}

function tripAuditValue(trip) {
  const { photo, remitoPhoto, customsExitPhoto, ...snapshot } = trip;
  return {
    ...snapshot,
    hasRemitoPhoto: Boolean(remitoPhoto || trip.hasRemitoPhoto || photo),
    hasCustomsExitPhoto: Boolean(customsExitPhoto || trip.hasCustomsExitPhoto)
  };
}

function normalizeTrip(trip) {
  return {
    ...trip,
    dispatchNumber: trip.dispatchNumber || "",
    packageCount: trip.packageCount ?? null,
    weightKg: trip.weightKg ?? null,
    emptyReturn: trip.emptyReturn === true,
    remitoPhoto: trip.remitoPhoto || trip.photo || "",
    customsExitPhoto: trip.customsExitPhoto || ""
  };
}

function mapAudit(row) {
  return {
    id: row.id,
    actorId: row.actor_id,
    actorName: row.actor_name,
    action: row.action,
    entityType: row.entity_type,
    recordId: row.record_id,
    previousValue: row.previous_value,
    newValue: row.new_value,
    createdAt: isoTimestamp(row.created_at)
  };
}

class JsonStore {
  constructor(dataDir) {
    this.stateFile = path.join(dataDir, "app.json");
    this.legacyUsersFile = path.join(dataDir, "users.json");
    this.queue = Promise.resolve();
  }

  async loadState() {
    const stored = await readJsonFile(this.stateFile, null);
    if (stored) {
      return {
        ...stored,
        trips: Array.isArray(stored.trips) ? stored.trips.map(normalizeTrip) : [],
        audit: Array.isArray(stored.audit) ? stored.audit : [],
        users: Array.isArray(stored.users) ? stored.users : []
      };
    }
    const legacyUsers = await readJsonFile(this.legacyUsersFile, []);
    return {
      users: Array.isArray(legacyUsers) ? legacyUsers.map((user) => ({
        id: user.id || randomUUID(),
        fullName: user.fullName || user.username,
        username: user.username,
        passwordHash: user.passwordHash,
        role: user.role === "admin" || user.role === "ADMIN" ? "ADMIN" : "CHOFER",
        active: user.active !== false,
        createdAt: user.createdAt || new Date().toISOString(),
        updatedAt: user.updatedAt || new Date().toISOString()
      })) : [],
      trips: [],
      audit: []
    };
  }

  async read(fn) {
    const operation = this.queue.then(async () => fn(await this.loadState()));
    this.queue = operation.catch(() => {});
    return operation;
  }

  async mutate(fn) {
    const operation = this.queue.then(async () => {
      const state = await this.loadState();
      const result = await fn(state);
      await writeJsonFile(this.stateFile, state);
      return result;
    });
    this.queue = operation.catch(() => {});
    return operation;
  }

  findUserByUsername(username) {
    return this.read((state) => copy(state.users.find((user) => user.username === username) || null));
  }

  findUserById(id) {
    return this.read((state) => copy(state.users.find((user) => user.id === id) || null));
  }

  listUsers() {
    return this.read((state) => state.users.map(publicUser).sort((a, b) => a.fullName.localeCompare(b.fullName, "es")));
  }

  createUser(input, actor) {
    return this.mutate((state) => {
      if (state.users.some((user) => user.username === input.username)) {
        const error = new Error("Ese nombre de usuario ya está en uso.");
        error.status = 409;
        throw error;
      }
      const now = new Date().toISOString();
      const user = {
        id: randomUUID(),
        ...input,
        createdAt: now,
        updatedAt: now
      };
      state.users.push(user);
      state.audit.unshift(auditEntry(actor, "USER_CREATED", "user", user.id, null, publicUser(user)));
      return copy(user);
    });
  }

  updateUser(id, actor, update, action = "USER_UPDATED") {
    return this.mutate((state) => {
      const index = state.users.findIndex((user) => user.id === id);
      if (index < 0) return null;
      const current = state.users[index];
      const previous = publicUser(current);
      const updated = { ...current, ...update(current), updatedAt: new Date().toISOString() };
      if (state.users.some((user, userIndex) => userIndex !== index && user.username === updated.username)) {
        const error = new Error("Ese nombre de usuario ya está en uso.");
        error.status = 409;
        throw error;
      }
      state.users[index] = updated;
      state.audit.unshift(auditEntry(actor, action, "user", id, previous, publicUser(updated)));
      return copy(updated);
    });
  }

  listTrips() {
    return this.read((state) => state.trips
      .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id)
      .map(tripSummary));
  }

  getTripPhoto(id, field) {
    return this.read((state) => {
      const trip = state.trips.find((item) => item.id === id);
      return trip ? {
        driverId: trip.driverId,
        photo: field === "customsExitPhoto" ? trip.customsExitPhoto || "" : trip.remitoPhoto || trip.photo || ""
      } : null;
    });
  }

  createTrip(input, actor) {
    return this.mutate((state) => {
      const id = Math.max(0, ...state.trips.map((trip) => trip.id)) + 1;
      const now = new Date().toISOString();
      const trip = {
        id,
        ...input,
        createdAt: now,
        modifiedAt: now,
        createdBy: actor.id,
        modifiedBy: actor.id
      };
      state.trips.push(trip);
      state.audit.unshift(auditEntry(actor, "TRIP_CREATED", "trip", id, null, tripAuditValue(trip)));
      return tripSummary(copy(trip));
    });
  }

  updateTrip(id, actor, change, action) {
    return this.mutate((state) => {
      const index = state.trips.findIndex((trip) => trip.id === id);
      if (index < 0) return null;
      const current = state.trips[index];
      const updated = {
        ...current,
        ...change(copy(current)),
        modifiedAt: new Date().toISOString(),
        modifiedBy: actor.id
      };
      state.trips[index] = updated;
      state.audit.unshift(auditEntry(actor, action, "trip", id, tripAuditValue(current), tripAuditValue(updated)));
      return tripSummary(copy(updated));
    });
  }

  listAudit() {
    return this.read((state) => copy(state.audit));
  }
}

class PostgresStore {
  constructor(connectionString) {
    const { Pool } = require("pg");
    this.pool = new Pool({ connectionString, max: 1, idleTimeoutMillis: 10000, allowExitOnIdle: true });
  }

  async findUserByUsername(username) {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE username = $1", [username]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async findUserById(id) {
    const { rows } = await this.pool.query("SELECT * FROM users WHERE id = $1", [id]);
    return rows[0] ? mapUser(rows[0]) : null;
  }

  async listUsers() {
    const { rows } = await this.pool.query("SELECT * FROM users ORDER BY full_name");
    return rows.map((row) => publicUser(mapUser(row)));
  }

  async insertAudit(client, entry) {
    await client.query(
      `INSERT INTO audit_log
        (actor_id, actor_name, action, entity_type, record_id, previous_value, new_value, created_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8)`,
      [entry.actorId, entry.actorName, entry.action, entry.entityType, entry.recordId,
        entry.previousValue == null ? null : JSON.stringify(entry.previousValue),
        entry.newValue == null ? null : JSON.stringify(entry.newValue), entry.createdAt]
    );
  }

  async createUser(input, actor) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO users (full_name, username, password_hash, role, active)
         VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [input.fullName, input.username, input.passwordHash, input.role, input.active]
      );
      const user = mapUser(rows[0]);
      await this.insertAudit(client, auditEntry(actor, "USER_CREATED", "user", user.id, null, publicUser(user)));
      await client.query("COMMIT");
      return user;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") {
        error.status = 409;
        error.message = "Ese nombre de usuario ya está en uso.";
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async updateUser(id, actor, change, action = "USER_UPDATED") {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const selected = await client.query("SELECT * FROM users WHERE id = $1 FOR UPDATE", [id]);
      if (!selected.rows[0]) {
        await client.query("ROLLBACK");
        return null;
      }
      const current = mapUser(selected.rows[0]);
      const previous = publicUser(current);
      const updated = { ...current, ...change(current), updatedAt: new Date().toISOString() };
      const { rows } = await client.query(
        `UPDATE users SET full_name = $2, username = $3, password_hash = $4, role = $5, active = $6,
          updated_at = NOW() WHERE id = $1 RETURNING *`,
        [id, updated.fullName, updated.username, updated.passwordHash, updated.role, updated.active]
      );
      const result = mapUser(rows[0]);
      await this.insertAudit(client, auditEntry(actor, action, "user", id, previous, publicUser(result)));
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (error.code === "23505") {
        error.status = 409;
        error.message = "Ese nombre de usuario ya está en uso.";
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async listTrips() {
    const { rows } = await this.pool.query(
      `SELECT t.id, t.trip_date, t.driver_id, t.client, t.origin, t.destination, t.remito, t.notes,
        t.dispatch_number, t.package_count, t.weight_kg, t.empty_return,
        t.status, t.invoice_amount, t.invoice_date, t.admin_notes, t.created_at, t.modified_at,
        t.created_by, t.modified_by,
        (COALESCE(NULLIF(t.remito_photo_data, ''), NULLIF(t.photo_data, ''), '') <> '') AS has_remito_photo,
        (t.customs_exit_photo_data <> '') AS has_customs_exit_photo,
        u.full_name AS driver_name
       FROM trips t
       JOIN users u ON u.id = t.driver_id ORDER BY t.trip_date DESC, t.id DESC`
    );
    return rows.map((row) => tripSummary(mapTrip(row)));
  }

  async getTripPhoto(id, field) {
    const column = field === "customsExitPhoto"
      ? "customs_exit_photo_data"
      : "COALESCE(NULLIF(remito_photo_data, ''), NULLIF(photo_data, ''), '')";
    const { rows } = await this.pool.query(
      `SELECT driver_id, ${column} AS photo FROM trips WHERE id = $1`,
      [id]
    );
    return rows[0] ? { driverId: rows[0].driver_id, photo: rows[0].photo } : null;
  }

  async createTrip(input, actor) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const { rows } = await client.query(
        `INSERT INTO trips
          (trip_date, driver_id, client, dispatch_number, origin, destination, remito,
           package_count, weight_kg, empty_return, notes, status, invoice_amount, invoice_date,
           admin_notes, remito_photo_data, customs_exit_photo_data, created_by, modified_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $18)
         RETURNING *, ''::text AS driver_name`,
        [input.date, input.driverId, input.client, input.dispatchNumber, input.origin, input.destination,
          input.remito, input.packageCount, input.weightKg, input.emptyReturn, input.notes, input.status,
          input.invoiceAmount, input.invoiceDate || null, input.adminNotes, input.remitoPhoto || "",
          input.customsExitPhoto || "", actor.id]
      );
      const trip = mapTrip(rows[0]);
      const driver = await client.query("SELECT full_name FROM users WHERE id = $1", [trip.driverId]);
      trip.driverName = driver.rows[0].full_name;
      await this.insertAudit(client, auditEntry(actor, "TRIP_CREATED", "trip", trip.id, null, tripAuditValue(trip)));
      await client.query("COMMIT");
      return tripSummary(trip);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async updateTrip(id, actor, change, action) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const selected = await client.query(
        `SELECT t.*, u.full_name AS driver_name FROM trips t
         JOIN users u ON u.id = t.driver_id WHERE t.id = $1 FOR UPDATE OF t`,
        [id]
      );
      if (!selected.rows[0]) {
        await client.query("ROLLBACK");
        return null;
      }
      const current = mapTrip(selected.rows[0]);
      const updated = { ...current, ...await change(copy(current)), modifiedBy: actor.id };
      const { rows } = await client.query(
        `UPDATE trips SET trip_date = $2, driver_id = $3, client = $4, dispatch_number = $5,
          origin = $6, destination = $7, remito = $8, package_count = $9, weight_kg = $10,
          empty_return = $11, notes = $12, status = $13, invoice_amount = $14, invoice_date = $15,
          admin_notes = $16, remito_photo_data = $17, customs_exit_photo_data = $18,
          modified_by = $19, modified_at = NOW()
         WHERE id = $1 RETURNING *`,
        [id, updated.date, updated.driverId, updated.client, updated.dispatchNumber, updated.origin,
          updated.destination, updated.remito, updated.packageCount, updated.weightKg, updated.emptyReturn,
          updated.notes, updated.status, updated.invoiceAmount, updated.invoiceDate || null, updated.adminNotes,
          updated.remitoPhoto || "", updated.customsExitPhoto || "", actor.id]
      );
      const saved = mapTrip({ ...rows[0], driver_name: updated.driverName });
      await this.insertAudit(client, auditEntry(actor, action, "trip", id, tripAuditValue(current), tripAuditValue(saved)));
      await client.query("COMMIT");
      return tripSummary(saved);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  async listAudit() {
    const { rows } = await this.pool.query("SELECT * FROM audit_log ORDER BY created_at DESC");
    return rows.map(mapAudit);
  }
}

function createStore(options = {}) {
  const connectionString = options.databaseUrl || process.env.DATABASE_URL;
  if (connectionString) return new PostgresStore(connectionString);
  if (process.env.VERCEL === "1") {
    throw new Error("DATABASE_URL debe configurarse para desplegar en Vercel.");
  }
  return new JsonStore(options.dataDir || process.env.DATA_DIR || path.join(__dirname, "data"));
}

module.exports = { createStore, publicUser };
