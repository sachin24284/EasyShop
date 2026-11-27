const express = require('express');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Redis = require('ioredis');
const client = require('prom-client');
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');

const PORT = process.env.PORT || 4002;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const INTERNAL_TOKEN = process.env.INTERNAL_TOKEN || 'internal-dev-token';
const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/easyshop_products';
const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';
const CACHE_TTL = 60;

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use(helmet());
app.use(express.json({ limit: '10kb' }));
app.use('/api/products', rateLimit({ windowMs: 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false, message: { error: 'Too many requests, slow down' } }));


// ---------- Redis (optional: service keeps working if it is down) ----------
const redis = new Redis(REDIS_URL, { maxRetriesPerRequest: 1, lazyConnect: true });
redis.on('error', () => {});
const cacheGet = async (k) => { try { return await redis.get(k); } catch { return null; } };
const cacheSet = async (k, v) => { try { await redis.set(k, v, 'EX', CACHE_TTL); } catch {} };
const cacheClear = async () => { try { const ks = await redis.keys('products:*'); if (ks.length) await redis.del(ks); } catch {} };

// ---------- Prometheus metrics ----------
client.collectDefaultMetrics();
const httpDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'HTTP request duration in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.01, 0.05, 0.1, 0.3, 0.5, 1, 2, 5],
});
const cacheHits = new client.Counter({ name: 'products_cache_hits_total', help: 'Product list cache hits' });
const cacheMisses = new client.Counter({ name: 'products_cache_misses_total', help: 'Product list cache misses' });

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
  res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({ status: 'products', db: mongoose.connection.readyState })
);

// ---------- Model ----------
const Product = mongoose.model(
  'Product',
  new mongoose.Schema(
    {
      name: { type: String, required: true },
      description: { type: String, default: '' },
      price: { type: Number, required: true, min: 0 },
      category: { type: String, default: 'General' },
      stock: { type: Number, default: 0, min: 0 },
      emoji: { type: String, default: '🛍️' },
    },
    { timestamps: true }
  )
);

// ---------- Auth helpers ----------
const requireAdmin = (req, res, next) => {
  try {
    const user = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), JWT_SECRET);
    if (user.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
    req.user = user;
    next();
  } catch {
    res.status(401).json({ error: 'Unauthorized' });
  }
};
const requireInternal = (req, res, next) =>
  req.headers['x-internal-token'] === INTERNAL_TOKEN ? next() : res.status(403).json({ error: 'Forbidden' });

// ---------- Routes ----------
app.get('/api/products', async (req, res) => {
  try {
    const { category = '', q = '' } = req.query;
    const key = `products:${category}:${q}`;
    const cached = await cacheGet(key);
    if (cached) {
      cacheHits.inc();
      return res.set('X-Cache', 'HIT').json(JSON.parse(cached));
    }
    cacheMisses.inc();
    const filter = {};
    if (category) filter.category = String(category);
    if (q) filter.name = { $regex: String(q).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const products = await Product.find(filter).sort({ createdAt: -1 });
    await cacheSet(key, JSON.stringify(products));
    res.set('X-Cache', 'MISS').json(products);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Failed to load products' });
  }
});

// Internal stock endpoint used by order-service (blocked at the gateway).
// qty > 0 reserves stock atomically, qty < 0 releases it.
app.post('/api/products/internal/reserve', requireInternal, async (req, res) => {
  const { productId, qty } = req.body || {};
  if (!mongoose.isValidObjectId(productId) || !Number.isInteger(qty) || qty === 0)
    return res.status(400).json({ error: 'productId and non-zero integer qty required' });
  const filter = qty > 0 ? { _id: productId, stock: { $gte: qty } } : { _id: productId };
  const product = await Product.findOneAndUpdate(filter, { $inc: { stock: -qty } }, { new: true });
  if (!product) return res.status(409).json({ error: 'Insufficient stock' });
  await cacheClear();
  res.json({ id: product._id, name: product.name, price: product.price, stock: product.stock });
});

app.get('/api/products/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(400).json({ error: 'Invalid id' });
  const p = await Product.findById(req.params.id);
  p ? res.json(p) : res.status(404).json({ error: 'Not found' });
});

app.post('/api/products', requireAdmin, async (req, res) => {
  try {
    const p = await Product.create(req.body);
    await cacheClear();
    res.status(201).json(p);
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.put('/api/products/:id', requireAdmin, async (req, res) => {
  try {
    const p = await Product.findByIdAndUpdate(req.params.id, req.body, { new: true, runValidators: true });
    await cacheClear();
    p ? res.json(p) : res.status(404).json({ error: 'Not found' });
  } catch (e) {
    res.status(400).json({ error: e.message });
  }
});

app.delete('/api/products/:id', requireAdmin, async (req, res) => {
  const p = await Product.findByIdAndDelete(req.params.id);
  await cacheClear();
  p ? res.json({ deleted: true }) : res.status(404).json({ error: 'Not found' });
});

// ---------- Startup + seed ----------
const SEED = [
  ['Wireless Headphones', 'Noise-cancelling over-ear headphones', 129.99, 'Electronics', 40, '🎧'],
  ['Smart Watch', 'Fitness tracking and notifications', 199.0, 'Electronics', 25, '⌚'],
  ['Mechanical Keyboard', 'RGB hot-swappable keyboard', 89.5, 'Electronics', 60, '⌨️'],
  ['Running Shoes', 'Lightweight daily trainers', 74.99, 'Fashion', 80, '👟'],
  ['Denim Jacket', 'Classic fit, 100% cotton', 59.0, 'Fashion', 35, '🧥'],
  ['Backpack', '25L water-resistant backpack', 45.0, 'Fashion', 100, '🎒'],
  ['Coffee Maker', 'Programmable 12-cup brewer', 69.99, 'Home', 30, '☕'],
  ['Desk Lamp', 'Dimmable LED with USB charging', 29.99, 'Home', 120, '💡'],
  ['Yoga Mat', 'Non-slip 6mm exercise mat', 24.5, 'Sports', 90, '🧘'],
  ['Water Bottle', 'Insulated stainless steel 750ml', 19.99, 'Sports', 150, '🥤'],
];

async function start() {
  for (;;) {
    try {
      await mongoose.connect(MONGO_URI);
      break;
    } catch {
      console.error('products: MongoDB not ready, retrying in 3s...');
      await new Promise((r) => setTimeout(r, 3000));
    }
  }
  console.log('products: connected to MongoDB');
  if ((await Product.countDocuments()) === 0) {
    await Product.insertMany(SEED.map(([name, description, price, category, stock, emoji]) => ({ name, description, price, category, stock, emoji })));
    console.log('products: seeded sample catalog');
  }
}
module.exports = app;
if (require.main === module) {
  start();
  app.listen(PORT, () => console.log(`product-service listening on ${PORT}`));
}
