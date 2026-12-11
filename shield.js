// Shared login UI helpers for Firebase Authentication.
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
      service: 'تعذر الاتصال بالخدمة. حاول مرة أخرى.',
      bad: 'اسم المستخدم أو كلمة المرور غير صحيحة.',
      access: 'هذا الحساب غير مصرح له بالدخول إلى هذه البوابة.'
    },
    en: {
      rem: 'Remember this device for 30 days',
      service: 'Unable to reach the service. Please try again.',
      bad: 'Invalid username or password.',
      access: 'This account is not authorized for this portal.'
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
    var rememberRow = document.createElement('label');
    var rememberBox = document.createElement('input');
    var rememberText = document.createElement('span');

    rememberRow.className = 'pm-rem';
    rememberBox.type = 'checkbox';
    rememberBox.checked = true;
    rememberRow.appendChild(rememberBox);
    rememberRow.appendChild(rememberText);
    form.insertBefore(rememberRow, button);
    if (box) box.insertBefore(logoImg('pm-logo-lg'), box.firstChild);
    if (error) error.setAttribute('role', 'alert');
    fields.forEach(addPasswordToggle);

    function showMessage(message) {
      if (error) error.textContent = message;
    }

    function updateText() { rememberText.textContent = TEXT[lang()].rem; }

    fields.forEach(function(field) {
      field.addEventListener('keydown', function(event) {
        if (event.key === 'Enter') {
          event.preventDefault();
          button.click();
        }
      });
    });

    new MutationObserver(updateText).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang']
    });
    updateText();

    return {
      attempt: async function(check) {
        button.disabled = true;
        try {
          var result = await check(rememberBox.checked);
          if (result) {
            showMessage('');
            return { ok: true, value: result, remember: rememberBox.checked };
          }
          showMessage(TEXT[lang()].bad);
          return { ok: false };
        } catch (requestError) {
          if (requestError && /^auth\/(invalid-credential|invalid-login-credentials|wrong-password|user-not-found)$/.test(requestError.code)) {
            showMessage(TEXT[lang()].bad);
          } else if (requestError && (requestError.code === 'database/permission-denied' || requestError.code === 'PERMISSION_DENIED')) {
            showMessage(TEXT[lang()].access);
          } else {
            showMessage(TEXT[lang()].service);
          }
          console.error(requestError);
          return { ok: false };
        } finally {
          button.disabled = false;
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
