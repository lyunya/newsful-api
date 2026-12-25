import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import config from '../config.js';

const AuthService = {
  getUserWithEmail(db, email) {
    return db('newsful_users').whereRaw('lower(email) = lower(?)', [email]).first();
  },
  getUserWithGoogleId(db, googleId) {
    return db('newsful_users').where({ google_id: googleId }).first();
  },
  linkGoogle(db, id, googleId) {
    return db('newsful_users').where({ id }).update({ google_id: googleId });
  },
  getUserById(db, id) {
    return db('newsful_users').where({ id }).first();
  },
  async comparePasswords(password, hash) {
    // Accounts created with Google have no password to match.
    if (!hash) return false;
    return bcrypt.compare(password, hash);
  },
  createJwt(user) {
    return jwt.sign({ id: user.id }, config.JWT_SECRET, {
      subject: user.email,
      expiresIn: config.JWT_EXPIRY,
      algorithm: 'HS256',
    });
  },
  verifyJwt(token) {
    return jwt.verify(token, config.JWT_SECRET, { algorithms: ['HS256'] });
  },
};

export default AuthService;
