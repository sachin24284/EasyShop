const request = require('supertest');
const jwt = require('jsonwebtoken');
const app = require('../server');

const token = jwt.sign({ id: 'u1', email: 'u@x.com', role: 'user' }, 'dev-secret-change-me');

describe('order-service (no database needed)', () => {
  test('GET /metrics works', async () => {
    const res = await request(app).get('/metrics');
    expect(res.status).toBe(200);
    expect(res.text).toContain('orders_created_total');
  });

  test('placing an order requires login', async () => {
    const res = await request(app).post('/api/orders').send({ items: [] });
    expect(res.status).toBe(401);
  });

  test('empty cart is rejected', async () => {
    const res = await request(app).post('/api/orders').set('Authorization', 'Bearer ' + token).send({ items: [] });
    expect(res.status).toBe(400);
  });

  test('invalid quantities are rejected', async () => {
    const res = await request(app)
      .post('/api/orders')
      .set('Authorization', 'Bearer ' + token)
      .send({ items: [{ productId: 'abc', qty: -2 }] });
    expect(res.status).toBe(400);
  });
});
