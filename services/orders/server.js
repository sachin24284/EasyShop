const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const client = require('prom-client');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const PORT = process.env.PORT || 4003;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN || 'internal-dev-token';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/easyshop_orders';
const PRODUCTS_URL = process.env.PRODUCTS_URL || 'http://localhost:4002';

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '10kb' }));
app.use('/api/orders', rateLimit({ windowMs: 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, slow down' } }));


// ---------- Prometheus metrics ----------
client.collectDefaultMetrics();
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});
const ordersCreated = new client.Counter({ name: 'orders_created_total', help: 'Orders successfully created' });
const ordersFailed = new client.Counter({ name: 'orders_failed_total', help: 'Orders rejected (stock, validation)', labelNames: ['reason'] });
const orderValue = new client.Histogram({
  name: 'order_value_dollars',
  help: 'Order total value',
  buckets: [10, 25, 50, 100, 250, 500, 1000],
});
const revenue = new client.Counter({ name: 'revenue_dollars_total', help: 'Total revenue' });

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
  res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ status: 'orders', db: mongoose.connection.readyState })
);

// ---------- Model ----------
const Order = mongoose.model(
  'Order',
  new mongoose.Schema(
    {
      userId: String,
      userEmail: String,
      items: [{ productId: String, name: String, price: Number, qty: Number }],
      total: Number,
      status: { type: String, default: 'PAID' }, // mock payment
    },
    { timestamps: true }
  )
);

const requireUser = (req, res, next) => {
  try {
    req.user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
};

const reserve = (productId, qty) =>
  fetch(`${PRODUCTS_URL}/api/products/internal/reserve`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-internal-token': INTERNAL_TOKEN },
    body: JSON.stringify({ productId, qty }),
    signal: AbortSignal.timeout(3000), // never hang on a slow product service
  });

// ---------- Routes ----------
app.post('/api/orders', requireUser, async (req, res) => {
  const { items } = req.body || {};
  if (!Array.isArray(items) || items.length === 0 || items.some((i) => !i.productId || !Number.isInteger(i.qty) || i.qty < 1)) {
    ordersFailed.inc({ reason: 'validation' });
    return res.status(400).json({ error: 'items: [{ productId, qty >= 1 }] required' });
  }
  const reserved = [];
  try {
    for (const { productId, qty } of items) {
      const r = await reserve(productId, qty);
      if (!r.ok) {
        for (const done of reserved) await reserve(done.productId, -done.qty); // roll back
        ordersFailed.inc({ reason: r.status === 409 ? 'stock' : 'product_error' });
        return res.status(r.status === 409 ? 409 : 502).json({ error: r.status === 409 ? 'Insufficient stock for an item' : 'Product service error' });
      }
      const p = await r.json();
      reserved.push({ productId, qty, name: p.name, price: p.price }); // price comes from the server, never the client
    }
    const total = Math.round(reserved.reduce((s, i) => s + i.price * i.qty, 0) * 100) / 100;
    const order = await Order.create({ userId: req.user.id, userEmail: req.user.email, items: reserved, total });
    ordersCreated.inc();
    orderValue.observe(total);
    revenue.inc(total);
    res.status(201).json(order);
  } catch (e) {
    console.error(e);
    for (const done of reserved) await reserve(done.productId, -done.qty).catch(() => {});
    const timedOut = e.name === 'TimeoutError' || e.name === 'AbortError';
    ordersFailed.inc({ reason: timedOut ? 'timeout' : 'error' });
    res.status(timedOut ? 504 : 500).json({ error: timedOut ? 'Product service timed out, please retry' : 'Could not place order' });
  }
});

app.get('/api/orders', requireUser, async (req, res) => {
  const filter = req.user.role === 'admin' && req.query.all === '1' ? {} : { userId: req.user.id };
  res.json(await Order.find(filter).sort({ createdAt: -1 }).limit(100));
});

// ---------- Startup ----------
async function connectDb() {
  for (;;) {
    try {
      await mongoose.connect(MONGO_URI);
      console.log('orders: connected to MongoDB');
      return;
    } catch {
      console.error('orders: MongoDB not ready, retrying in 3s...');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
}
module.exports = app;
if (require.main === module) {
  connectDb();
  app.listen(PORT, () => console.log(`order-service listening on ${PORT}`));
}
