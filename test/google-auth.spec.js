import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import jwt from 'jsonwebtoken';
import supertest from 'supertest';
import { makeApp } from '../src/app.js';
import AuthService from '../src/auth/auth-service.js';
import { clearGoogleKeys } from '../src/auth/google-auth.js';
import { makeTestDb, cleanTables, seedUsers, testUsers } from './helpers.js';

const CLIENT_ID = 'newsful-test.apps.googleusercontent.com';
const google = generateKeyPairSync('rsa', { modulusLength: 2048 });
const stranger = generateKeyPairSync('rsa', { modulusLength: 2048 });

// Stands in for Google's published keys.
const googleKeys = async () =>
  Response.json(
    {
      keys: [
        { ...google.publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256' },
      ],
    },
    { headers: { 'cache-control': 'public, max-age=3600' } }
  );

const token = (claims = {}, { key = google.privateKey, ...options } = {}) =>
  jwt.sign(
    { sub: 'google-1', email: 'new@test.com', email_verified: true, ...claims },
    key,
    {
      algorithm: 'RS256',
      keyid: 'k1',
      audience: CLIENT_ID,
      issuer: 'https://accounts.google.com',
      expiresIn: '1h',
      ...options,
    }
  );

const db = makeTestDb();
const app = makeApp(db);
const signIn = (body) => supertest(app).post('/api/auth/google').send(body);
const countUsers = async () =>
  Number((await db('newsful_users').count())[0].count);

beforeEach(async () => {
  clearGoogleKeys();
  app.set('googleClientId', CLIENT_ID);
  app.set('googleFetchImpl', googleKeys);
  await cleanTables(db);
});
after(() => db.destroy());

test('POST /api/auth/google creates an account, then logs in to it', async () => {
  const created = await signIn({ credential: token() }).expect(201);
  assert.equal(created.body.user.email, 'new@test.com');
  const payload = AuthService.verifyJwt(created.body.authToken);
  assert.equal(payload.id, created.body.user.id);

  // The Google account decides, even after its address changes.
  const again = await signIn({
    credential: token({ email: 'renamed@test.com' }),
  }).expect(200);
  assert.deepEqual(again.body.user, created.body.user);
  assert.equal(await countUsers(), 1);
});

test('POST /api/auth/google gives a session that can save articles', async () => {
  const { body } = await signIn({ credential: token() }).expect(201);
  await supertest(app)
    .post('/api/saved-articles')
    .set('Authorization', `Bearer ${body.authToken}`)
    .send({ title: 'A story', url: 'https://example.com/a' })
    .expect(201);
});

test('POST /api/auth/google asks for the password before linking an existing account', async () => {
  const [user] = await seedUsers(db);
  const credential = token({ email: testUsers[0].email.toUpperCase() });

  const asked = await signIn({ credential }).expect(409);
  assert.equal(asked.body.code, 'password_required');
  assert.equal(asked.body.email, user.email);
  assert.equal(asked.body.authToken, undefined);

  await signIn({ credential, password: 'WrongP@ss1' }).expect(401);
  assert.equal((await AuthService.getUserById(db, user.id)).google_id, null);

  const linked = await signIn({
    credential,
    password: testUsers[0].password,
  }).expect(200);
  assert.equal(linked.body.user.id, user.id);

  // From now on either way in works.
  const google = await signIn({ credential }).expect(200);
  assert.equal(google.body.user.id, user.id);
  await supertest(app).post('/api/auth/login').send(testUsers[0]).expect(200);
});

test('POST /api/auth/google does not move an address to a second Google account', async () => {
  await signIn({ credential: token() }).expect(201);
  const res = await signIn({ credential: token({ sub: 'google-2' }) }).expect(409);
  assert.equal(res.body.code, undefined);
});

test('POST /api/auth/google rejects tokens that are not for this app or not from Google', async () => {
  const [header, , signature] = token().split('.');
  const forged = Buffer.from(
    JSON.stringify({ sub: 'x', email: 'x@test.com', email_verified: true })
  ).toString('base64url');

  for (const [reason, credential] of Object.entries({
    'another app': token({}, { audience: 'someone-else' }),
    'another issuer': token({}, { issuer: 'https://evil.test' }),
    expired: token({}, { expiresIn: '-1m' }),
    'unverified email': token({ email_verified: false }),
    'signed by someone else': token({}, { key: stranger.privateKey }),
    'unknown key': token({}, { keyid: 'k2' }),
    'changed contents': `${header}.${forged}.${signature}`,
    unsigned: jwt.sign({ sub: 'x' }, '', { algorithm: 'none', keyid: 'k1' }),
    'signed with the shared secret': jwt.sign({ sub: 'x' }, 'dev-only-secret', {
      keyid: 'k1',
    }),
    garbage: 'not-a-token',
  })) {
    const res = await signIn({ credential });
    assert.equal(res.status, 401, reason);
  }
  assert.equal(await countUsers(), 0);
});

test('POST /api/auth/google validates the request body', async () => {
  await signIn({}).expect(400);
  await signIn({ credential: 1 }).expect(400);
  await signIn({ credential: token(), password: {} }).expect(400);
});

test('POST /api/auth/google answers 503 when it is off or Google is down', async () => {
  app.set('googleFetchImpl', () => Promise.reject(new Error('offline')));
  await signIn({ credential: token() }).expect(503);
  app.set('googleClientId', '');
  await signIn({ credential: token() }).expect(503);
});

test('a Google account has no password to log in with', async () => {
  await signIn({ credential: token() }).expect(201);
  const res = await supertest(app)
    .post('/api/auth/login')
    .send({ email: 'new@test.com', password: 'P@ssword1' })
    .expect(401);
  assert.equal(res.body.error, 'Incorrect email or password');
});
