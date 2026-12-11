// Shared login UI helpers. Cloudflare Turnstile verification is enforced server-side.
(function() {
  'use strict';

  if (typeof document === 'undefined') {
    module.exports = {};
    return;
  }

  if (top !== self) {
    document.documentElement.style.display = 'none';
    try {
      top.location = self.location;
    } catch (error) {
      // The frame stays hidden if the browser blocks cross-origin navigation.
    }
  }

  var $ = function(selector) {
    return document.querySelector(selector);
  };
  var lang = function() {
    return /^ar/i.test(document.documentElement.lang) ? 'ar' : 'en';
  };
  var esc = function(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, function(character) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[character];
    });
  };

  var TEXT = {
    ar: {
      rem: 'تذكر هذا الجهاز لمدة 30 يوماً',
      need: 'يرجى إكمال تحقق Cloudflare قبل تسجيل الدخول.',
      setup: 'تحقق Cloudflare غير مُعد. يرجى إبلاغ الإدارة.',
      failed: 'تعذر التحقق. حدّث التحقق وحاول مرة أخرى.',
      service: 'تعذر الاتصال بالخدمة. حاول مرة أخرى.',
      perm: 'الخادم يفتقد صلاحية Token Creator. راجع خطوات الإعداد في README.',
      deploy: 'دوال الخادم غير منشورة بعد. نفّذ firebase deploy --only functions.',
      bad: 'اسم المستخدم أو كلمة المرور غير صحيحة.'
    },
    en: {
      rem: 'Remember this device for 30 days',
      need: 'Complete Cloudflare verification before signing in.',
      setup: 'Cloudflare verification is not configured. Contact Management.',
      failed: 'Verification failed. Refresh the challenge and try again.',
      service: 'Unable to reach the service. Please try again.',
      perm: 'The server is missing the Token Creator role. See the setup steps in the README.',
      deploy: 'The server functions are not deployed yet. Run firebase deploy --only functions.',
      bad: 'Invalid username or password.'
    }
  };

  var LOGO = [
    'logo.png',
    'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="2" y="2" width="44" height="44" rx="10" fill="#fff"/><path d="M24 8C17 18 13 23.5 13 29a11 11 0 0 0 22 0c0-5.5-4-11-11-21z" fill="#C8102E"/><path d="M24 19c-3 5-5 7.5-5 10a5 5 0 0 0 10 0c0-2.5-2-5-5-10z" fill="#D99B26"/><rect x="8" y="39" width="32" height="4" rx="2" fill="#0B2545"/></svg>')
  ];

  function logoImg(className) {
    var image = new Image();
    var fallbackIndex = 0;
    image.className = className;
    image.alt = 'Petromaint';
    image.referrerPolicy = 'no-referrer';
    image.decoding = 'async';
    image.onerror = function() {
      fallbackIndex++;
      if (fallbackIndex < LOGO.length) image.src = LOGO[fallbackIndex];
      else image.onerror = null;
    };
    image.src = LOGO[0];
    return image;
  }

  function addPasswordToggle(field) {
    if (field.type !== 'password') return;
    var wrapper = document.createElement('div');
    var button = document.createElement('button');
    wrapper.className = 'pm-pw';
    button.type = 'button';
    button.className = 'pm-eye pm-eye-in';
    button.textContent = '\uD83D\uDC41';
    button.setAttribute('aria-label', 'Show / hide password');
    button.onclick = function() {
      field.type = field.type === 'password' ? 'text' : 'password';
    };
    field.parentNode.insertBefore(wrapper, field);
    wrapper.appendChild(field);
    wrapper.appendChild(button);
  }

  function mount(options) {
    var box = $(options.box);
    var button = $(options.btn);
    var error = $(options.err);
    var fields = options.fields.map($);
    var form = button.parentNode;
    var token = '';
    var widgetId = null;
    var rememberRow = document.createElement('label');
    var rememberBox = document.createElement('input');
    var rememberText = document.createElement('span');
    var challenge = document.createElement('div');
    var siteKey = window.PETROMAINT_TURNSTILE_SITE_KEY;

    rememberRow.className = 'pm-rem';
    rememberBox.type = 'checkbox';
    rememberBox.checked = true;
    rememberRow.appendChild(rememberBox);
    rememberRow.appendChild(rememberText);
    challenge.className = 'pm-turnstile';
    challenge.setAttribute('aria-live', 'polite');
    form.insertBefore(challenge, button);
    form.insertBefore(rememberRow, button);
    if (box) box.insertBefore(logoImg('pm-logo-lg'), box.firstChild);
    if (error) error.setAttribute('role', 'alert');
    fields.forEach(addPasswordToggle);

    function showMessage(message) {
      if (error) error.textContent = message;
    }

    function resetChallenge() {
      token = '';
      if (widgetId !== null && window.turnstile) {
        try {
          window.turnstile.reset(widgetId);
          return true;
        } catch (resetError) {
          console.error('Cloudflare Turnstile reset failed.', resetError);
          showMessage(TEXT[lang()].service);
        }
      }
      return false;
    }

    function updateText() {
      var text = TEXT[lang()];
      rememberText.textContent = text.rem;
      if (widgetId === null) {
        challenge.textContent = siteKey
          ? (lang() === 'ar' ? 'جارٍ تحميل تحقق Cloudflare…' : 'Loading Cloudflare verification…')
          : text.setup;
      }
    }

    fields.forEach(function(field) {
      field.addEventListener('keydown', function(event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          button.click();
        }
      });
    });

    if (siteKey && siteKey.indexOf('REPLACE_') !== 0 && window.turnstile) {
      try {
        widgetId = window.turnstile.render(challenge, {
          sitekey: siteKey,
          action: 'login',
          theme: 'light',
          size: window.innerWidth <= 380 ? 'compact' : 'normal',
          callback: function(value) {
            token = value;
            showMessage('');
          },
          'expired-callback': function() {
            token = '';
          },
          'error-callback': function() {
            token = '';
            showMessage(TEXT[lang()].failed);
          },
          'timeout-callback': function() {
            token = '';
            showMessage(TEXT[lang()].failed);
          }
        });
        if (widgetId === null || widgetId === undefined) {
          throw new Error('Cloudflare Turnstile did not return a widget ID.');
        }
      } catch (renderError) {
        button.disabled = true;
        challenge.textContent = TEXT[lang()].service;
        showMessage(TEXT[lang()].service);
        console.error('Cloudflare Turnstile render failed.', renderError);
      }
    } else {
      button.disabled = true;
      showMessage(TEXT[lang()].setup);
      if (siteKey && siteKey.indexOf('REPLACE_') !== 0) {
        challenge.textContent = TEXT[lang()].service;
      }
    }

    new MutationObserver(updateText).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang']
    });
    updateText();

    return {
      attempt: async function(check) {
        if (!token) {
          showMessage(TEXT[lang()].need);
          return { ok: false };
        }

        var currentToken = token;
        button.disabled = true;
        try {
          var result = await check(rememberBox.checked, currentToken);
          if (result) {
            showMessage('');
            return { ok: true, value: result, remember: rememberBox.checked };
          }
          showMessage(TEXT[lang()].bad);
          return { ok: false };
        } catch (requestError) {
          if (requestError && /^auth\/(invalid-credential|wrong-password|user-not-found)$/.test(requestError.code)) {
            showMessage(TEXT[lang()].bad);
          } else if (requestError && requestError.code === 'functions/not-found') {
            showMessage(TEXT[lang()].deploy);
          } else if (requestError && requestError.code === 'functions/unauthenticated') {
            showMessage(TEXT[lang()].failed);
          } else {
            showMessage(TEXT[lang()].service);
          }
          console.error(requestError);
          return { ok: false };
        } finally {
          button.disabled = !resetChallenge();
        }
      }
    };
  }

  function reveal(button) {
    var code = button.previousElementSibling;
    code.textContent = code.textContent === '\u2022\u2022\u2022\u2022\u2022\u2022'
      ? code.dataset.s
      : '\u2022\u2022\u2022\u2022\u2022\u2022';
  }

  function translatePage() {
    var language = lang();
    [].forEach.call(document.querySelectorAll('[data-ar]'), function(element) {
      element.textContent = element.getAttribute('data-' + language);
    });
    [].forEach.call(document.querySelectorAll('[data-ph-ar]'), function(element) {
      element.placeholder = element.getAttribute('data-ph-' + language);
    });
  }

  var labelTimer;
  function labelTables() {
    [].forEach.call(document.querySelectorAll('table'), function(table) {
      var header = table.tHead && table.tHead.rows[0];
      if (!header || !table.tBodies[0]) return;
      var names = [].map.call(header.cells, function(cell) {
        return cell.textContent.trim();
      });
      [].forEach.call(table.tBodies[0].rows, function(row) {
        [].forEach.call(row.cells, function(cell, index) {
          cell.setAttribute('data-label', names[index] || '');
        });
      });
    });
  }

  function init() {
    [].forEach.call(document.querySelectorAll('[data-pm-logo]'), function(element) {
      element.appendChild(logoImg('pm-logo'));
    });
    [].forEach.call(document.querySelectorAll('table'), function(table) {
      var wrapper = document.createElement('div');
      wrapper.className = 'pm-scroll';
      table.parentNode.insertBefore(wrapper, table);
      wrapper.appendChild(table);
    });
    labelTables();
    new MutationObserver(function() {
      clearTimeout(labelTimer);
      labelTimer = setTimeout(labelTables, 30);
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    translatePage();
    new MutationObserver(translatePage).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang']
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  window.PMShield = {
    esc: esc,
    mount: mount,
    reveal: reveal
  };
})();
