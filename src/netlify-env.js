// Netlify doesn't set NODE_ENV for functions. Without it the app would run in
// development mode: a publicly known JWT secret and no TLS to Postgres.
// Import this before anything that reads src/config.js.
process.env.NODE_ENV ??= 'production';
