import { getOrderConfiguration, submitOrder } from './src/order-api.js';

const ORDER_API_PATH = '/api/order';

function methodNotAllowed() {
  return new Response(JSON.stringify({ error: 'method_not_allowed' }), {
    status: 405,
    headers: {
      Allow: 'GET, POST',
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname !== ORDER_API_PATH) {
      return env.ASSETS.fetch(request);
    }

    if (request.method === 'GET') {
      return getOrderConfiguration(env);
    }
    if (request.method === 'POST') {
      return submitOrder(request, env);
    }
    return methodNotAllowed();
  }
};
