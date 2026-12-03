// Shared browser-side login UX protection. Firebase enforces authentication and authorization.
(function() {
  'use strict';

  // sha-256 written out by hand, because crypto.subtle only exists on https/localhost
  // and this should also work when the page is opened over plain http
  var encoder = new TextEncoder(),
    K = new Uint32Array(64),
    H0 = new Uint32Array(8),
    W = new Uint32Array(64);
  (function() {
    // round constants = cube roots of the first 64 primes, saves typing a giant table
    var n = 2,
      c = 0,
      i,
      p;
    while (c < 64) {
      p = 1;
      for (i = 2; i * i <= n; i++) if (n % i === 0) {
        p = 0;
        break
      }
      if (p) {
        if (c < 8) H0[c] = (Math.sqrt(n) % 1) * 4294967296;
        K[c++] = (Math.cbrt(n) % 1) * 4294967296
      }
      n++
    }
  })();
  function sha(s) {
    var b = encoder.encode(s),
      l = b.length,
      n = (l + 72 >> 6) << 6,
      u = new Uint8Array(n),
      d,
      o,
      i,
      x,
      y,
      t,
      z,
      r = '',
      h = Uint32Array.from(H0),
      A,
      B,
      C,
      D,
      E,
      F,
      G,
      Q;
    u.set(b);
    u[l] = 128;
    d = new DataView(u.buffer);
    d.setUint32(n - 8, Math.floor(l / 536870912));
    d.setUint32(n - 4, (l << 3) >>> 0);
    for (o = 0; o < n; o += 64) {
      for (i = 0; i < 16; i++) W[i] = d.getUint32(o + 4 * i);
      for (i = 16; i < 64; i++) {
        x = W[i - 15];
        y = W[i - 2];
        W[i] = W[i - 16] + (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) + W[i - 7] + (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10))
      }
      A = h[0];
      B = h[1];
      C = h[2];
      D = h[3];
      E = h[4];
      F = h[5];
      G = h[6];
      Q = h[7];
      for (i = 0; i < 64; i++) {
        t = Q + (((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7))) + ((E & F) ^ (~E & G)) + K[i] + W[i];
        z = (((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10))) + ((A & B) ^ (A & C) ^ (B & C));
        Q = G;
        G = F;
        F = E;
        E = (D + t) >>> 0;
        D = C;
        C = B;
        B = A;
        A = (t + z) >>> 0
      }
      h[0] += A;
      h[1] += B;
      h[2] += C;
      h[3] += D;
      h[4] += E;
      h[5] += F;
      h[6] += G;
      h[7] += Q
    }
    for (i = 0; i < 8; i++) r += ('0000000' + h[i].toString(16)).slice(-8);
    return r
  }

  // lets node load this file so the hash can be tested, browsers skip it
  if (typeof document === 'undefined') {
    module.exports = { sha: sha };
    return
  }

  // don't let other sites put us in an iframe
  if (top !== self) {
    document.documentElement.style.display = 'none';
    try {
      top.location = self.location
    } catch (e) {}
  }

  var $ = function(s) {
    return document.querySelector(s)
  },
    lang = function() {
    return /^ar/i.test(document.documentElement.lang) ? 'ar' : 'en'
  },
    rand = function() {
    var a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.prototype.map.call(a, function(x) {
      return ('0' + x.toString(16)).slice(-2)
    }).join('')
  },
    esc = function(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function(c) {
      return {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[c]
    })
  },
    sleep = function(ms) {
    return new Promise(function(r) {
      setTimeout(r, ms)
    })
  };

  // all the on-screen text, Arabic + English
  var TEXT = {
    ar: {
      hc: 'تحقق من أنك إنسان',
      busy: 'جارٍ التحقق…',
      ok: 'تم التحقق بنجاح',
      err: 'فشل التحقق، حاول مرة أخرى',
      by: 'حماية Petromaint',
      rem: 'تذكر هذا الجهاز لمدة 30 يوماً',
      need: 'يرجى التحقق من أنك إنسان أولاً.',
      service: 'تعذر الاتصال بالخدمة. حاول مرة أخرى.',
      bad: 'اسم المستخدم أو كلمة المرور غير صحيحة. المحاولات المتبقية: ',
      lock: 'تم حظر هذا الجهاز مؤقتاً بعد 3 محاولات خاطئة. أعد المحاولة بعد '
    },
    en: {
      hc: 'Verify you are human',
      busy: 'Verifying…',
      ok: 'Success!',
      err: 'Verification failed. Try again',
      by: 'Protected by Petromaint Shield',
      rem: 'Remember this device for 30 days',
      need: 'Please verify you are human first.',
      service: 'Unable to reach the service. Please try again.',
      bad: 'Invalid username or password. Attempts left: ',
      lock: 'This device is blocked after 3 failed attempts. Try again in '
    }
  };

  // logo.png first, then the little drop icon so the header never shows a broken image
  var LOGO = ['logo.png', 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect x="2" y="2" width="44" height="44" rx="10" fill="#fff"/><path d="M24 8C17 18 13 23.5 13 29a11 11 0 0 0 22 0c0-5.5-4-11-11-21z" fill="#C8102E"/><path d="M24 19c-3 5-5 7.5-5 10a5 5 0 0 0 10 0c0-2.5-2-5-5-10z" fill="#D99B26"/><rect x="8" y="39" width="32" height="4" rx="2" fill="#0B2545"/></svg>')];
  function logoImg(cls) {
    var i = new Image(),
      n = 0;
    i.className = cls;
    i.alt = 'Petromaint';
    i.referrerPolicy = 'no-referrer';
    i.decoding = 'async';
    i.onerror = function() {
      n++;
      if (n < LOGO.length) i.src = LOGO[n];
      else i.onerror = null
    };
    i.src = LOGO[0];
    return i
  }

  // device lock: 3 wrong tries and the device is blocked for 30 minutes.
  // stored in localStorage AND a cookie, so clearing only one of them doesn't help
  var LOCK_KEY = 'pm_lock',
    MAX_TRIES = 3,
    LOCK_MS = 18e5;
  function writeLock(o) {
    var n = Date.now(),
      on = o.u > n;
    try {
      localStorage.setItem(LOCK_KEY, JSON.stringify(o))
    } catch (e) {}
    document.cookie = 'pm_lk=' + (on ? o.u : 0) + '; max-age=' + (on ? Math.ceil((o.u - n) / 1e3) : 0) + '; path=/; SameSite=Strict' + (location.protocol === 'https:' ? '; Secure' : '')
  }

  // also catches the clock being set back to cheat the timer
  function readLock() {
    var o,
      m,
      n = Date.now();
    try {
      o = JSON.parse(localStorage.getItem(LOCK_KEY))
    } catch (e) {}
    o = o && typeof o === 'object' ? o : {
      f: 0,
      u: 0,
      s: 0
    };
    m = document.cookie.match(/(?:^|; )pm_lk=(\d+)/);
    if (m && +m[1] > o.u) o.u = +m[1];
    if (o.u > n) {
      if (o.s && n < o.s - 5000) o.u += o.s - n;
      o.s = n;
      writeLock(o)
    }
    return o
  }

  // counts real taps / clicks / keys. Faked events from a script have isTrusted = false and don't count
  var realEvents = {
    n: 0
  };

  ['pointerdown', 'pointermove', 'touchstart', 'keydown', 'wheel', 'scroll'].forEach(function(t) {
    addEventListener(t, function(e) {
      if (e.isTrusted) realEvents.n++
    }, {
      capture: true,
      passive: true
    })
  });

  // the obvious automation flags. A decent bot hides them, a lazy one doesn't
  function isBot() {
    var u = navigator.userAgent;
    return navigator.webdriver === true || /HeadlessChrome|PhantomJS|Puppeteer|Playwright/i.test(u) || !navigator.languages || !navigator.languages.length
  }

  // tiny proof of work: keep hashing until one starts with 000. Nothing for a person, a bit annoying for a script
  async function proofOfWork() {
    var c = rand(),
      n = 0;
    for (;; n++) {
      if (sha(c + n).slice(0, 3) === '000') return true;
      if (n % 700 === 699) await sleep(0)
    }
  }

  // eye button on password fields. A typo can now cost a lockout, so people should see what they typed
  function addPasswordToggle(f) {
    if (f.type !== 'password') return;
    var d = document.createElement('div'),
      b = document.createElement('button');
    d.className = 'pm-pw';
    b.type = 'button';
    b.className = 'pm-eye pm-eye-in';
    b.textContent = '\uD83D\uDC41';
    b.setAttribute('aria-label', 'Show / hide password');
    b.onclick = function() {
      f.type = f.type === 'password' ? 'text' : 'password'
    };
    f.parentNode.insertBefore(d, f);
    d.appendChild(f);
    d.appendChild(b)
  }

  // builds the human check + remember box and hooks up the login button
  function mount(opts) {
    var box = $(opts.box),
      btn = $(opts.btn),
      err = $(opts.err),
      fields = opts.fields.map($),
      state = 'idle',
      verifiedAt = 0,
      lockTimer,
      trap = document.createElement('input'),
      humanBtn = document.createElement('button'),
      rememberRow = document.createElement('label'),
      rememberBox = document.createElement('input'),
      rememberText = document.createElement('span'),
      form = btn.parentNode;
    trap.className = 'pm-hp';
    trap.name = 'pm_trap_url';
    trap.tabIndex = -1;
    trap.autocomplete = 'off';
    trap.setAttribute('aria-hidden', 'true');
    humanBtn.type = 'button';
    humanBtn.className = 'pm-hc';
    humanBtn.setAttribute('role', 'checkbox');
    humanBtn.innerHTML = '<span class="pm-box"></span><span class="pm-t"></span><span class="pm-by"></span>';
    rememberRow.className = 'pm-rem';
    rememberBox.type = 'checkbox';
    rememberBox.checked = true;
    rememberRow.appendChild(rememberBox);
    rememberRow.appendChild(rememberText);
    form.insertBefore(trap, btn);
    form.insertBefore(humanBtn, btn);
    form.insertBefore(rememberRow, btn);
    box.insertBefore(logoImg('pm-logo-lg'), box.firstChild);
    err.setAttribute('role', 'alert');
    fields.forEach(addPasswordToggle);
    function updateText() {
      var t = TEXT[lang()];
      humanBtn.querySelector('.pm-t').textContent = t[{
        idle: 'hc',
        busy: 'busy',
        ok: 'ok',
        err: 'err'
      }[state]];
      humanBtn.querySelector('.pm-by').textContent = t.by;
      rememberText.textContent = t.rem;
      humanBtn.setAttribute('aria-checked', state === 'ok');
      humanBtn.dataset.s = state
    }
    function setState(s) {
      state = s;
      updateText()
    }
    function showMsg(t, l) {
      err.textContent = t;
      err.classList.toggle('pm-lockmsg', !!l)
    }
    function showLock() {
      var ms = readLock().u - Date.now(),
        L = ms > 0,
        s;
      [btn, humanBtn].concat(fields).forEach(function(e) {
        e.disabled = L
      });
      clearTimeout(lockTimer);
      if (L) {
        s = Math.ceil(ms / 1e3);
        showMsg(TEXT[lang()].lock + ('0' + (s / 60 | 0)).slice(-2) + ':' + ('0' + s % 60).slice(-2), 1);
        lockTimer = setTimeout(showLock, 1000)
      } else if (err.classList.contains('pm-lockmsg')) showMsg('')
    }
    humanBtn.addEventListener('click', async function(e) {
      if (state === 'busy' || state === 'ok') return;
      var t0 = Date.now(),
        good;
      setState('busy');
      good = e.isTrusted && realEvents.n > 0 && !isBot() && performance.now() > 1000 && await proofOfWork();
      await sleep(Math.max(0, 1100 - (Date.now() - t0)));
      if (good) {
        verifiedAt = Date.now();
        setState('ok')
      } else setState('err')
    });
    fields.forEach(function(f) {
      f.addEventListener('keydown', function(e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          btn.click()
        }
      })
    });
    addEventListener('storage', showLock);
    new MutationObserver(updateText).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang']
    });
    updateText();
    showLock();
    return {
      attempt: async function(check) {
        var info = readLock(),
          result = null;
        if (info.u > Date.now()) {
          showLock();
          return {
            ok: false
          }
        }
        if (!(state === 'ok' && Date.now() - verifiedAt < 3e5)) {
          showMsg(TEXT[lang()].need);
          return {
            ok: false
          }
        }
        btn.disabled = true;
        // something in the hidden field means a bot filled the form, so don't even check the password
        if (!trap.value) {
          try {
            result = await check(rememberBox.checked)
          } catch (e) {
            if (e && ['auth/invalid-credential', 'auth/wrong-password', 'auth/user-not-found'].indexOf(e.code) !== -1) {
              result = null
            } else {
              btn.disabled = false;
              setState('idle');
              showMsg(TEXT[lang()].service);
              return {
                ok: false
              }
            }
          }
        }
        btn.disabled = false;
        setState('idle');
        if (result) {
          info.f = 0;
          writeLock(info);
          showMsg('');
          return {
            ok: true,
            value: result,
            remember: rememberBox.checked
          }
        }
        info.f++;
        if (info.f >= MAX_TRIES) {
          info.u = Date.now() + LOCK_MS;
          info.f = 0
        }
        writeLock(info);
        if (info.u > Date.now()) showLock();
        else showMsg(TEXT[lang()].bad + (MAX_TRIES - info.f));
        return {
          ok: false
        }
      }
    }
  }

  // tap the eye in the HR table to show / hide an employee password
  function reveal(b) {
    var c = b.previousElementSibling;
    c.textContent = c.textContent === '\u2022\u2022\u2022\u2022\u2022\u2022' ? c.dataset.s : '\u2022\u2022\u2022\u2022\u2022\u2022'
  }

  // swaps the text of anything with data-ar / data-en, runs again whenever <html lang> changes
  function translatePage() {
    var a = lang();
    [].forEach.call(document.querySelectorAll('[data-ar]'), function(e) {
      e.textContent = e.getAttribute('data-' + a)
    });
    [].forEach.call(document.querySelectorAll('[data-ph-ar]'), function(e) {
      e.placeholder = e.getAttribute('data-ph-' + a)
    })
  }

  // on phones the tables become cards and every cell needs its column title as a label. Copied from the <th>s
  var labelTimer;
  function label() {
    [].forEach.call(document.querySelectorAll('table'), function(t) {
      var h = t.tHead && t.tHead.rows[0];
      if (!h || !t.tBodies[0]) return;
      var n = [].map.call(h.cells, function(c) {
        return c.textContent.trim()
      });
      [].forEach.call(t.tBodies[0].rows, function(r) {
        [].forEach.call(r.cells, function(c, i) {
          c.setAttribute('data-label', n[i] || '')
        })
      })
    })
  }

  function init() {
    [].forEach.call(document.querySelectorAll('[data-pm-logo]'), function(e) {
      e.appendChild(logoImg('pm-logo'))
    });
    [].forEach.call(document.querySelectorAll('table'), function(t) {
      var d = document.createElement('div');
      d.className = 'pm-scroll';
      t.parentNode.insertBefore(d, t);
      d.appendChild(t)
    });
    label();
    new MutationObserver(function() {
      clearTimeout(labelTimer);
      labelTimer = setTimeout(label, 30)
    }).observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true
    });
    translatePage();
    new MutationObserver(translatePage).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang']
    })
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

  // the stuff the pages are allowed to call
  window.PMShield = {
    esc: esc,
    rand: rand,
    mount: mount,
    reveal: reveal
  };
})();
