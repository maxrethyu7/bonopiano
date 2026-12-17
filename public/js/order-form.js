document.addEventListener('DOMContentLoaded', function() {
  var form = document.getElementById('order-form');
  if (!form) {
    return;
  }

  var submitButton = form.querySelector('[type="submit"]');
  var status = document.getElementById('order-form-status');
  var privacyAcknowledged = document.getElementById('order-privacy');
  var measurementField = document.getElementById('order-measurement');
  var turnstileToken = '';
  var turnstileWidgetId = null;
  var sending = false;
  var submitted = false;

  var selections = {
    'grand:S': {
      type: 'grand',
      size: 'S',
      translationKey: 'orderForm.selection.grandS',
      minLength: 155,
      maxLength: 170
    },
    'grand:M': {
      type: 'grand',
      size: 'M',
      translationKey: 'orderForm.selection.grandM',
      minLength: 171,
      maxLength: 183
    },
    'piano:one': {
      type: 'piano',
      size: 'one',
      translationKey: 'orderForm.selection.piano',
      minLength: 70,
      maxLength: 200
    },
    'custom:custom': {
      type: 'custom',
      size: 'custom',
      translationKey: 'orderForm.selection.custom',
      minLength: 184,
      maxLength: 274
    }
  };
  var params = new URLSearchParams(window.location.search);
  var selection = selections[params.get('type') + ':' + params.get('size')];

  if (!selection) {
    form.hidden = true;
    document.getElementById('order-form-invalid').hidden = false;
    return;
  }

  form.elements.namedItem('productType').value = selection.type;
  form.elements.namedItem('productSize').value = selection.size;
  measurementField.min = selection.minLength;
  measurementField.max = selection.maxLength;
  form.querySelector('[data-order-selection-summary]').setAttribute(
    'data-i18n',
    selection.translationKey
  );
  document.dispatchEvent(new CustomEvent('orderFormReady'));

  function setStatus(key, type) {
    status.setAttribute('data-i18n', key);
    status.classList.remove('is-error', 'is-success');
    if (type) {
      status.classList.add(type);
    }
    document.dispatchEvent(new CustomEvent('orderFormReady'));
  }

  function updateSubmitButton() {
    submitButton.disabled = !turnstileToken || sending || submitted;
  }

  function resetTurnstile() {
    turnstileToken = '';
    updateSubmitButton();
    if (window.turnstile && turnstileWidgetId !== null) {
      window.turnstile.reset(turnstileWidgetId);
    }
  }

  function loadTurnstileScript() {
    if (window.turnstile) {
      return Promise.resolve();
    }

    return new Promise(function(resolve, reject) {
      var script = document.createElement('script');
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
      script.async = true;
      script.defer = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }

  async function configureTurnstile() {
    var configResponse;
    try {
      configResponse = await fetch('/api/order', {
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      });
    } catch (error) {
      console.error('Order form configuration could not be loaded.', error);
      setStatus('orderForm.configError', 'is-error');
      return;
    }

    if (!configResponse.ok) {
      setStatus('orderForm.configError', 'is-error');
      return;
    }

    var config;
    try {
      config = await configResponse.json();
    } catch (error) {
      console.error('Order form configuration returned invalid JSON.', error);
      setStatus('orderForm.configError', 'is-error');
      return;
    }

    if (!config.turnstileSiteKey) {
      setStatus('orderForm.configError', 'is-error');
      return;
    }

    try {
      await loadTurnstileScript();
      turnstileWidgetId = window.turnstile.render('#turnstile-widget', {
        sitekey: config.turnstileSiteKey,
        action: 'order',
        theme: 'auto',
        callback: function(token) {
          turnstileToken = token;
          updateSubmitButton();
          setStatus('orderForm.ready');
        },
        'expired-callback': function() {
          turnstileToken = '';
          updateSubmitButton();
          setStatus('orderForm.captchaExpired', 'is-error');
        },
        'error-callback': function() {
          turnstileToken = '';
          updateSubmitButton();
          setStatus('orderForm.captchaError', 'is-error');
        }
      });
    } catch (error) {
      console.error('Cloudflare Turnstile could not be initialized.', error);
      setStatus('orderForm.configError', 'is-error');
    }
  }

  form.addEventListener('submit', async function(event) {
    event.preventDefault();
    if (!form.reportValidity() || !turnstileToken || sending || submitted) {
      return;
    }

    sending = true;
    updateSubmitButton();
    setStatus('orderForm.sending');

    var payload = {
      productType: selection.type,
      productSize: selection.size,
      name: form.elements.namedItem('name').value,
      email: form.elements.namedItem('email').value,
      phone: form.elements.namedItem('phone').value,
      instrumentBrand: form.elements.namedItem('instrumentBrand').value,
      instrumentModel: form.elements.namedItem('instrumentModel').value,
      instrumentMeasurementCm: Number(measurementField.value),
      street: form.elements.namedItem('street').value,
      postalCode: form.elements.namedItem('postalCode').value,
      city: form.elements.namedItem('city').value,
      country: form.elements.namedItem('country').value,
      comment: form.elements.namedItem('comment').value,
      privacyAcknowledged: privacyAcknowledged.checked,
      turnstileToken: turnstileToken
    };

    try {
      var response = await fetch('/api/order', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });
      var result;
      try {
        result = await response.json();
      } catch (error) {
        result = {};
      }

      if (!response.ok) {
        var errorKey = result.error === 'captcha_failed'
          ? 'orderForm.captchaError'
          : result.error === 'service_unavailable'
            ? 'orderForm.configError'
            : 'orderForm.sendError';
        setStatus(errorKey, 'is-error');
        resetTurnstile();
        return;
      }

      submitted = true;
      setStatus('orderForm.sendSuccess', 'is-success');
    } catch (error) {
      console.error('Order form submission failed.', error);
      setStatus('orderForm.sendError', 'is-error');
      resetTurnstile();
    } finally {
      sending = false;
      updateSubmitButton();
    }
  });

  configureTurnstile();
});
