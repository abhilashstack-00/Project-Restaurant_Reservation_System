// Runs with: npm test
// Uses a temporary in-memory MongoDB, never the one in .env.
const { before, beforeEach, after, test } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { MongoMemoryServer } = require('mongodb-memory-server');

const app = require('../server');
const Reservation = require('../models/Reservation');
const seedTables = require('../utils/seedTables');
const { findAndBookTable } = require('../services/reservationService');

const SLOT = { date: '2030-01-15', timeSlot: '19:00-20:00' };

let database;
let server;
let api;

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri());
  await Reservation.init(); // wait until the unique index exists
  await seedTables();
  server = app.listen(0);
  api = `http://localhost:${server.address().port}/api`;
});

beforeEach(() => Reservation.deleteMany({}));

after(async () => {
  server?.close();
  await mongoose.disconnect();
  await database?.stop();
});

const book = (guests, slot = SLOT) =>
  findAndBookTable({ userId: new mongoose.Types.ObjectId(), guests, ...slot });

const send = async (method, path, { token, body } = {}) => {
  const response = await fetch(api + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
    body: body && JSON.stringify(body),
  });
  return { status: response.status, ...(await response.json()) };
};

let count = 0;
const signUp = async (extra = {}) => {
  count += 1;
  const body = { name: 'Test', email: `person${count}@example.com`, password: 'secret123', ...extra };
  return (await send('POST', '/auth/register', { body })).data;
};

test('a party gets the smallest table that fits', async () => {
  assert.equal((await book(2)).table.capacity, 2);
  assert.equal((await book(3)).table.capacity, 4);
  assert.equal((await book(9)).table.capacity, 10);
});

test('when the small tables are taken, the next size up is used', async () => {
  await book(2);
  await book(2);
  assert.equal((await book(2)).table.capacity, 4);
});

test('a party larger than every table is refused', async () => {
  await assert.rejects(book(11), { statusCode: 404 });
});

test('15 people booking the same slot at once: 10 tables, 10 bookings, no table twice', async () => {
  const results = await Promise.allSettled(Array.from({ length: 15 }, () => book(1)));
  const booked = results.filter((result) => result.status === 'fulfilled');
  const refused = results.filter((result) => result.status === 'rejected');

  assert.equal(booked.length, 10);
  assert.equal(new Set(booked.map((result) => result.value.table.tableNumber)).size, 10);
  assert.ok(refused.every((result) => result.reason.statusCode === 409));
});

test('the same table can be booked for another time slot', async () => {
  const evening = await book(10);
  const lunch = await book(10, { ...SLOT, timeSlot: '12:00-13:00' });
  assert.equal(evening.table.tableNumber, lunch.table.tableNumber);
});

test('cancelling a booking frees its table', async () => {
  const { token } = await signUp();
  const first = await send('POST', '/reservations', { token, body: { ...SLOT, guests: 10 } });
  assert.equal(first.status, 201);
  assert.equal((await send('POST', '/reservations', { token, body: { ...SLOT, guests: 10 } })).status, 409);

  assert.equal((await send('DELETE', `/reservations/${first.data._id}`, { token })).status, 200);
  assert.equal((await send('POST', '/reservations', { token, body: { ...SLOT, guests: 10 } })).status, 201);
});

test('customers can\'t cancel each other\'s bookings', async () => {
  const [owner, other] = [await signUp(), await signUp()];
  const { data } = await send('POST', '/reservations', { token: owner.token, body: { ...SLOT, guests: 2 } });
  assert.equal((await send('DELETE', `/reservations/${data._id}`, { token: other.token })).status, 403);
});

test('signing up never makes an admin, and only admins see every booking', async () => {
  const user = await signUp({ role: 'admin' });
  assert.equal(user.role, 'customer');
  assert.equal((await send('GET', '/reservations', { token: user.token })).status, 403);
  assert.equal((await send('GET', '/reservations')).status, 401);
});
