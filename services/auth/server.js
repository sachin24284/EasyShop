const express = require('express');
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const client = require('prom-client');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const PORT = process.env.PORT || 4001;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/easyshop_auth';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@easyshop.com').toLowerCase();

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '10kb' }));
app.use('/api/auth/login', rateLimit({ windowMs: 15 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, slow down' } }));
app.use('/api/auth/register', rateLimit({ windowMs: 60 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, slow down' } }));


// ---------- Prometheus metrics ----------
client.collectDefaultMetrics();
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});
const usersRegistered = new client.Counter({ name: 'users_registered_total', help: 'Users registered' });
const loginFailures = new client.Counter({ name: 'login_failures_total', help: 'Failed login attempts' });

app.use((req, res, next) => {
  if (req.path === '/metrics') return next();
  const end = httpDuration.startTimer();
  res.on('finish', () => {
    const route = req.route ? req.baseUrl + req.route.path : 'unmatched';
    end({ method: req.method, route, status_code: res.statusCode });
  });
  next();
});

app.get('/metrics', async (_req, res) => {
  res.set('Content-Type', client.register.contentType);
  res.end(await client.register.metrics());
});
app.get('/health', (_req, res) =>
  res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ status: 'auth', db: mongoose.connection.readyState })
);

// ---------- Model ----------
const User = mongoose.model(
  'User',
  new mongoose.Schema(
    {
      name: { type: String, required: true, trim: true },
      email: { type: String, required: true, unique: true, lowercase: true },
      password: { type: String, required: true },
      role: { type: String, enum: ['user', 'admin'], default: 'user' },
    },
    { timestamps: true }
  )
);

const sign = (u) =>
  jwt.sign({ id: u._id, email: u.email, name: u.name, role: u.role }, JWT_SECRET, { expiresIn: '8h' });
const publicUser = (u) => ({ id: u._id, name: u.name, email: u.email, role: u.role });

// ---------- Routes ----------
app.post('/api/auth/register', async (req, res) => {
  try {
    const { name, email, password } = req.body || {};
    if (!name || !email || !password || password.length < 6)
      return res.status(400).json({ error: 'name, email and password (min 6 chars) are required' });
    if (await User.findOne({ email: email.toLowerCase() })) return res.status(409).json({ error: 'Email already registered' });
    const user = await User.create({
      name,
      email,
      password: await bcrypt.hash(password, 10),
      role: email.toLowerCase() === ADMIN_EMAIL ? 'admin' : 'user',
    });
    usersRegistered.inc();
    res.status(201).json({ token: sign(user), user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Registration failed' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};
    const user = email && (await User.findOne({ email: email.toLowerCase() }));
    if (!user || !(await bcrypt.compare(password || '', user.password))) {
      loginFailures.inc();
      return res.status(401).json({ error: 'Invalid credentials' });
    }
    res.json({ token: sign(user), user: publicUser(user) });
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Login failed' });
  }
});

app.get('/api/auth/me', (req, res) => {
  try {
    const token = (req.headers.authorization || '').replace('Bearer ', '');
    res.json({ user: jwt.verify(token, JWT_SECRET) });
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
});

// ---------- Startup ----------
async function connectWithRetry() {
  for (;;) {
    try {
      await mongoose.connect(MONGO_URI);
      console.log('auth: connected to MongoDB');
      return;
    } catch (e) {
      console.error('auth: MongoDB not ready, retrying in 3s...');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
module.exports = app;
if (require.main === module) {
  connectWithRetry();
  app.listen(PORT, () => console.log(`auth-service listening on ${PORT}`));
}
