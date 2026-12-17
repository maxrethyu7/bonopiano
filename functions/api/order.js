const MAX_BODY_SIZE = 12000;

const products = {
  'grand:S': {
    label: 'Flügel / Grand piano, Größe / size S',
    subject: 'Bestellung BONO Schalldämpfung Flügel Größe S',
    minLength: 155,
    maxLength: 170
  },
  'grand:M': {
    label: 'Flügel / Grand piano, Größe / size M',
    subject: 'Bestellung BONO Schalldämpfung Flügel Größe M',
    minLength: 171,
    maxLength: 183
  },
  'piano:one': {
    label: 'Klavier / Upright piano, Einheitsgröße / one size',
    subject: 'Bestellung BONO Schalldämpfung Klavier',
    minLength: 70,
    maxLength: 200
  },
  'custom:custom': {
    label: 'Flügel / Grand piano, Sonderanfertigung / custom-made',
    subject: 'Anfrage BONO Schalldämpfung Sonderanfertigung',
    minLength: 184,
    maxLength: 274
  }
};

function jsonResponse(body, status) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function hasRequiredSettings(env) {
  return [
    env.RESEND_API_KEY,
    env.ORDER_FROM_EMAIL,
    env.ORDER_TO_EMAIL,
    env.TURNSTILE_SECRET_KEY,
    env.TURNSTILE_SITE_KEY
  ].every((value) => typeof value === 'string' && value.trim());
}

function readText(value, maxLength, optional, multiline) {
  if (value === undefined && optional) {
    return '';
  }
  if (typeof value !== 'string') {
    return null;
  }

  const normalized = value
    .replace(/\r\n?/g, '\n')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim();

  if (!multiline && /[\r\n]/.test(normalized)) {
    return null;
  }
  if (optional && !normalized) {
    return '';
  }
  if (!normalized || normalized.length > maxLength) {
    return null;
  }
  return normalized;
}

function validateOrder(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }

  if (
    typeof payload.productType !== 'string' ||
    typeof payload.productSize !== 'string'
  ) {
    return null;
  }

  if (payload.privacyAcknowledged !== true) {
    return null;
  }

  const productKey = payload.productType + ':' + payload.productSize;
  if (!Object.prototype.hasOwnProperty.call(products, productKey)) {
    return null;
  }
  const product = products[productKey];
  if (!product) {
    return null;
  }

  const name = readText(payload.name, 120, false, false);
  const email = readText(payload.email, 254, false, false);
  const phone = readText(payload.phone, 40, true, false);
  const brand = readText(payload.instrumentBrand, 120, false, false);
  const model = readText(payload.instrumentModel, 120, false, false);
  const street = readText(payload.street, 180, false, false);
  const postalCode = readText(payload.postalCode, 20, false, false);
  const city = readText(payload.city, 120, false, false);
  const country = readText(payload.country, 80, false, false);
  const comment = readText(payload.comment, 2000, true, true);
  const turnstileToken = readText(payload.turnstileToken, 2048, false, false);
  const measurement = Number(payload.instrumentMeasurementCm);

  if (
    !name ||
    !email ||
    !/^[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+$/.test(email) ||
    phone === null ||
    !brand ||
    !model ||
    !street ||
    !postalCode ||
    !city ||
    !country ||
    comment === null ||
    !turnstileToken ||
    !Number.isInteger(measurement) ||
    measurement < product.minLength ||
    measurement > product.maxLength
  ) {
    return null;
  }

  return {
    name,
    email,
    phone,
    brand,
    model,
    street,
    postalCode,
    city,
    country,
    comment,
    measurement,
    product,
    turnstileToken
  };
}

export async function onRequestGet({ env }) {
  if (!hasRequiredSettings(env)) {
    return jsonResponse({ error: 'service_unavailable' }, 503);
  }

  return jsonResponse({ turnstileSiteKey: env.TURNSTILE_SITE_KEY.trim() }, 200);
}

export async function onRequestPost({ request, env }) {
  if (request.headers.get('Origin') !== new URL(request.url).origin) {
    return jsonResponse({ error: 'invalid_origin' }, 403);
  }

  if (!request.headers.get('Content-Type')?.toLowerCase().startsWith('application/json')) {
    return jsonResponse({ error: 'invalid_content_type' }, 415);
  }

  const declaredLength = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_SIZE) {
    return jsonResponse({ error: 'request_too_large' }, 413);
  }

  let rawBody;
  try {
    rawBody = await request.text();
  } catch {
    return jsonResponse({ error: 'invalid_request' }, 400);
  }

  if (new TextEncoder().encode(rawBody).byteLength > MAX_BODY_SIZE) {
    return jsonResponse({ error: 'request_too_large' }, 413);
  }

  let payload;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return jsonResponse({ error: 'invalid_json' }, 400);
  }

  const order = validateOrder(payload);
  if (!order) {
    return jsonResponse({ error: 'invalid_order' }, 400);
  }

  if (!hasRequiredSettings(env)) {
    return jsonResponse({ error: 'service_unavailable' }, 503);
  }

  let turnstileResponse;
  try {
    turnstileResponse = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          secret: env.TURNSTILE_SECRET_KEY,
          response: order.turnstileToken
        })
      }
    );
  } catch {
    console.error('Turnstile verification request failed.');
    return jsonResponse({ error: 'verification_unavailable' }, 502);
  }

  if (!turnstileResponse.ok) {
    console.error('Turnstile verification returned HTTP', turnstileResponse.status);
    return jsonResponse({ error: 'verification_unavailable' }, 502);
  }

  let verification;
  try {
    verification = await turnstileResponse.json();
  } catch {
    console.error('Turnstile verification returned invalid JSON.');
    return jsonResponse({ error: 'verification_unavailable' }, 502);
  }

  const requestHostname = new URL(request.url).hostname;
  if (
    !verification ||
    typeof verification !== 'object' ||
    !verification.success ||
    verification.hostname !== requestHostname ||
    verification.action !== 'order'
  ) {
    return jsonResponse({ error: 'captcha_failed' }, 400);
  }

  const text = [
    'Neue Anfrage über das BONO-Bestellformular',
    '',
    'Produkt: ' + order.product.label,
    'Hersteller/Marke: ' + order.brand,
    'Modell: ' + order.model,
    'Instrumentenmaß: ' + order.measurement + ' cm',
    '',
    'Kundendaten',
    'Name: ' + order.name,
    'E-Mail: ' + order.email,
    'Telefon: ' + (order.phone || 'Nicht angegeben'),
    '',
    'Lieferadresse',
    order.street,
    order.postalCode + ' ' + order.city,
    order.country,
    '',
    'Kommentar',
    order.comment || 'Kein Kommentar'
  ].join('\n');

  let emailResponse;
  try {
    emailResponse = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + env.RESEND_API_KEY,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: env.ORDER_FROM_EMAIL,
        to: [env.ORDER_TO_EMAIL],
        reply_to: order.email,
        subject: order.product.subject,
        text
      })
    });
  } catch {
    console.error('Resend email request failed.');
    return jsonResponse({ error: 'email_delivery_failed' }, 502);
  }

  if (!emailResponse.ok) {
    console.error('Resend email request returned HTTP', emailResponse.status);
    return jsonResponse({ error: 'email_delivery_failed' }, 502);
  }

  return jsonResponse({ ok: true }, 200);
}
