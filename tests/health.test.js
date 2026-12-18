import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NODE_ENV = 'test';

const { default: app } = await import('../src/app.js');

const startTestServer = () =>
  new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });

const requestJson = (url) =>
  new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let raw = '';
        res.on('data', (chunk) => {
          raw += chunk;
        });
        res.on('end', () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: JSON.parse(raw),
          });
        });
      })
      .on('error', reject);
  });

test('GET /api/v1/health returns expected AQUANEX health payload', async () => {
  const { server, baseUrl } = await startTestServer();

  try {
    const response = await requestJson(`${baseUrl}/api/v1/health`);
    assert.equal(response.statusCode, 200);
    assert.deepEqual(response.body, {
      success: true,
      message: 'AQUANEX backend is running',
    });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test('GET /api/v1/unknown-route returns standardized 404 error payload', async () => {
  const { server, baseUrl } = await startTestServer();

  try {
    const response = await requestJson(`${baseUrl}/api/v1/unknown-route`);
    assert.equal(response.statusCode, 404);
    assert.equal(response.body.success, false);
    assert.match(response.body.message, /Requested endpoint does not exist/);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});
