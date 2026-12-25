import express from 'express';
import AuthService from './auth-service.js';
import { verifyGoogleToken } from './google-auth.js';
import UsersService from '../users/users-service.js';
import config from '../config.js';
import { authRateLimit } from '../middleware/rate-limit.js';

const authRouter = express.Router();

const session = (user) => ({
  authToken: AuthService.createJwt(user),
  user: { id: user.id, email: user.email },
});

authRouter.post('/login', authRateLimit, async (req, res) => {
  const { email, password } = req.body ?? {};

  for (const [field, value] of Object.entries({ email, password })) {
    if (!value) {
      return res.status(400).json({ error: `Missing '${field}' in request body` });
    }
    if (typeof value !== 'string') {
      return res.status(400).json({ error: `'${field}' must be a string` });
    }
  }

  const db = req.app.get('db');
  const user = await AuthService.getUserWithEmail(db, email);
  const passwordMatches = user
    ? await AuthService.comparePasswords(password, user.password)
    : false;

  if (!user || !passwordMatches) {
    return res.status(401).json({ error: 'Incorrect email or password' });
  }

  res.json({
    ...session(user),
    // Legacy field kept for older clients
    userId: user.id,
  });
});

// Logs in with Google, creating the account on first use. `credential` is the
// ID token from Google's button.
//
// Sign-up never checks that an email address belongs to whoever typed it. So
// when the address already has an account, that account's password is needed
// once before Google can open it. Linking silently would let anyone register
// someone else's address and later share the account with its owner.
authRouter.post('/google', authRateLimit, async (req, res) => {
  const clientId = req.app.get('googleClientId') ?? config.GOOGLE_CLIENT_ID;
  if (!clientId) {
    return res.status(503).json({ error: 'Google sign-in is not set up' });
  }

  const { credential, password } = req.body ?? {};
  if (!credential) {
    return res
      .status(400)
      .json({ error: "Missing 'credential' in request body" });
  }
  for (const [field, value] of Object.entries({ credential, password })) {
    if (value !== undefined && typeof value !== 'string') {
      return res.status(400).json({ error: `'${field}' must be a string` });
    }
  }

  let google;
  try {
    google = await verifyGoogleToken(credential, {
      clientId,
      fetchImpl: req.app.get('googleFetchImpl') || fetch,
    });
  } catch (error) {
    console.error('Google sign-in unavailable:', error.message);
    return res
      .status(503)
      .json({ error: 'Google sign-in is unavailable right now' });
  }
  if (!google) {
    return res
      .status(401)
      .json({ error: 'Google sign-in failed or expired. Please try again.' });
  }

  const db = req.app.get('db');
  const linked = await AuthService.getUserWithGoogleId(db, google.googleId);
  if (linked) return res.json(session(linked));

  const existing = await AuthService.getUserWithEmail(db, google.email);
  if (!existing) {
    try {
      const user = await UsersService.insertUser(db, {
        email: google.email,
        google_id: google.googleId,
      });
      return res.status(201).json(session(user));
    } catch (error) {
      // Two first sign-ins raced past the checks above.
      if (error.code === '23505') {
        return res
          .status(409)
          .json({ error: 'That account was just created. Please try again.' });
      }
      throw error;
    }
  }

  // The address belongs to an account tied to a different Google account.
  if (existing.google_id) {
    return res.status(409).json({ error: 'Email already taken' });
  }
  if (!password) {
    return res.status(409).json({
      error: 'This email already has an account',
      code: 'password_required',
      email: existing.email,
    });
  }
  if (!(await AuthService.comparePasswords(password, existing.password))) {
    return res.status(401).json({ error: 'Incorrect password' });
  }
  await AuthService.linkGoogle(db, existing.id, google.googleId);
  res.json(session(existing));
});

export default authRouter;
