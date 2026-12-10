const queues = new WeakMap();

export async function withConnection(db, work) {
  if (db.withConnection) return db.withConnection(work);
  // SQLite transactions must remain isolated while an async handler awaits.
  const previous = queues.get(db) ?? Promise.resolve();
  let release;
  const next = new Promise(resolve => { release = resolve; });
  queues.set(db, next);
  await previous;
  try {
    return await work(db);
  } finally {
    release();
    if (queues.get(db) === next) queues.delete(db);
  }
}

export async function withTransaction(db, work) {
  await db.exec(db.dialect === 'postgres' ? 'BEGIN' : 'BEGIN IMMEDIATE');
  try {
    if (db.dialect === 'postgres') {
      // Serialize read/validate/write operations across the application's instances.
      await db.exec('SELECT pg_advisory_xact_lock(2095246901)');
    }
    const result = await work();
    await db.exec('COMMIT');
    return result;
  } catch (error) {
    await db.exec('ROLLBACK');
    throw error;
  }
}
