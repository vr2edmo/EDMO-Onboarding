import { STORAGE_ROOT } from '../config/env.js'; // loads .env so MONGOMS_SYSTEM_BINARY applies
import fsp from 'node:fs/promises';
import { afterAll, afterEach, beforeAll } from 'vitest';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

let mongod: MongoMemoryServer;

beforeAll(async () => {
  mongod = await MongoMemoryServer.create();
  await mongoose.connect(mongod.getUri('tce_test'));
});

afterEach(async () => {
  const collections = await mongoose.connection.db!.collections();
  await Promise.all(collections.map((c) => c.deleteMany({})));
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongod.stop();
  await fsp.rm(STORAGE_ROOT, { recursive: true, force: true });
});
