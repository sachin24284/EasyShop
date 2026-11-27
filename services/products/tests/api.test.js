const request = require('supertest');
const app = require('../server');

describe('product-service (no database needed)', () => {
  test('GET /metrics works', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('products_cache_hits_total');
  });

  test('creating a product requires an admin token', async () => {
    const res = await request(app).post('/api/products').send({ name: 'x', price: 1 });
    expect(res.status).toBe(401);
  });

  test('internal stock endpoint rejects calls without the internal token', async () => {
    const res = await request(app).post('/api/products/internal/reserve').send({ productId: 'x', qty: 1 });
    expect(res.status).toBe(403);
  });

  test('internal stock endpoint validates input when the token is right', async () => {
    const res = await request(app)
      .post('/api/products/internal/reserve')
      .set('x-internal-token', 'internal-dev-token')
      .send({ productId: 'not-an-id', qty: 1 });
    expect(res.status).toBe(400);
  });

  test('invalid product id is rejected', async () => {
    const res = await request(app).get('/api/products/not-an-id');
    expect(res.status).toBe(400);
  });
});
