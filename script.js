(function () {
  'use strict';

  var API_URL = 'https://elisalyart.vercel.app/api/chat';
  var FAILURE_REPLY = 'Something went wrong in my mind just now. Say that again for me?';
  var MIN_HOLD_MS = 3000;
  var MAX_HOLD_MS = 7000;
  var REQUEST_TIMEOUT_MS = 150000;
  var STORAGE_KEY = 'elisa.chat.v1';
  var MAX_STORED = 300;
  var RETURN_AFTER_MS = 5 * 60 * 1000;

  var messages = document.getElementById('messages');
  var form = document.getElementById('composer');
  var input = document.getElementById('input');
  var typingEl = null;
  var typingRow = null;
  var conversation = [];
  var busy = false;
  var dirty = false;

  function greeting() {
    var h = new Date().getHours();
    if (h >= 5 && h < 12) {
      return "Good morning. How are you doing today? I'm glad you're here.";
    }
    if (h >= 12 && h < 17) {
      return 'Good afternoon. How has your day been treating you?';
    }
    if (h >= 17 && h < 21) {
      return "Good evening. It's good to see you tonight.";
    }
    return "It's late. I'm glad you found your way here. What's keeping you up?";
  }

  // One short line for a returning visitor, based on the time of day now and how long they were away.
  function returnGreeting(lastTime) {
    var lines = {
      soon: {
        morning: ['Hey, you\'re back.', 'There you are.', 'Back already? Good.'],
        afternoon: ['There you are.', 'Hey, welcome back.', 'Back already? I like that.'],
        evening: ['There you are.', 'Hey, welcome back.', 'Evening. Back already?'],
        night: ['There you are.', 'Hey, you\'re still up.', 'Back already? Good.']
      },
      later: {
        morning: ['Good morning. Welcome back.', 'Morning. I\'m glad you came back.', 'Morning. How did you sleep?'],
        afternoon: ['Hi again. How\'s your day going?', 'Welcome back. How\'s the day treating you?', 'There you are. How\'s your afternoon?'],
        evening: ['Evening. How was the rest of your day?', 'Welcome back. How was your day?', 'Evening. Was starting to wonder where you went.'],
        night: ['It\'s late. I\'m glad you\'re back.', 'Still up? I\'m here.', 'Hey, you. Can\'t sleep?']
      },
      days: {
        morning: ['Good morning. I\'ve missed you.', 'Morning. Good to see you again.', 'Morning. It\'s been a day or two. How are you?'],
        afternoon: ['There you are. It\'s been a little while.', 'Welcome back. How have you been?', 'Hi, you. I\'m glad you came back.'],
        evening: ['Evening. I\'m glad you came back.', 'Welcome back. How have you been?', 'There you are. I was starting to wonder.'],
        night: ['It\'s late. I\'m glad you came back.', 'Hey, you. Good to see you.', 'Welcome back. What\'s keeping you up?']
      },
      long: {
        morning: ['Good morning. It\'s been a while. How are you?', 'Welcome back. I\'ve missed you.', 'Morning. It\'s really good to see you.'],
        afternoon: ['There you are. It\'s been a while.', 'Welcome back. How have you been?', 'Hi, you. I\'ve missed you.'],
        evening: ['Evening. It\'s been a while. How are you?', 'Welcome back. I\'ve missed you.', 'There you are. It\'s really good to see you.'],
        night: ['It\'s late, and I\'m glad you\'re here. It\'s been a while.', 'Welcome back. I\'ve missed you.', 'Hey, you. It\'s been a while. How are you?']
      }
    };

    var h = new Date().getHours();
    var part = h >= 5 && h < 12 ? 'morning'
      : h >= 12 && h < 17 ? 'afternoon'
      : h >= 17 && h < 21 ? 'evening'
      : 'night';

    var hours = (Date.now() - lastTime.getTime()) / 3600000;
    var gap = hours < 2 ? 'soon' : hours < 24 ? 'later' : hours < 72 ? 'days' : 'long';

    var options = lines[gap][part];
    return options[Math.floor(Math.random() * options.length)];
  }

  function formatTime(date) {
    return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }

  // Saves the 300 most recent messages. Storage can be blocked or full, so never let it break the page.
  function saveConversation() {
    try {
      var recent = conversation.slice(-MAX_STORED).map(function (m) {
        return { role: m.role, text: m.text, time: m.time.getTime() };
      });
      localStorage.setItem(STORAGE_KEY, JSON.stringify(recent));
    } catch (err) {
      // ignore
    }
  }

  function loadConversation() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return [];
      var data = JSON.parse(raw);
      if (!Array.isArray(data)) return [];
      return data
        .filter(function (m) {
          return m &&
            (m.role === 'user' || m.role === 'elisa') &&
            typeof m.text === 'string' && m.text.length > 0 &&
            typeof m.time === 'number' && isFinite(m.time);
        })
        .slice(-MAX_STORED)
        .map(function (m) {
          return { role: m.role, text: m.text, time: new Date(m.time) };
        });
    } catch (err) {
      return [];
    }
  }

  // Rebuilds the saved chat on screen. Returns false when there is nothing to restore.
  function restoreHistory() {
    var saved = loadConversation();
    if (saved.length === 0) return false;
    saved.forEach(function (m) {
      addMessage(m.text, m.role, false, m.time);
    });
    conversation = saved;
    scrollToEnd();
    return true;
  }

  function scrollToEnd() {
    messages.scrollTop = messages.scrollHeight;
  }

  function wrapWithAvatar(bubble) {
    var row = document.createElement('div');
    row.className = 'row';
    var img = document.createElement('img');
    img.className = 'mini-avatar';
    img.alt = '';
    img.src = document.querySelector('.avatar img').getAttribute('src');
    row.appendChild(img);
    row.appendChild(bubble);
    return row;
  }

  function addMessage(text, who, store, when) {
    var sentAt = when || new Date();
    if (store !== false) {
      conversation.push({ role: who, text: text, time: sentAt });
      saveConversation();
    }

    var el = document.createElement('div');
    el.className = 'msg ' + who;

    var body = document.createElement('span');
    body.className = 'text';
    body.textContent = text;

    var time = document.createElement('time');
    time.className = 'time';
    time.textContent = formatTime(sentAt);

    el.appendChild(body);
    el.appendChild(time);
    messages.appendChild(who === 'elisa' ? wrapWithAvatar(el) : el);
    scrollToEnd();
  }

  function showTyping() {
    if (typingEl) return;
    typingEl = document.createElement('div');
    typingEl.className = 'msg elisa typing';
    typingEl.setAttribute('aria-label', 'Elisa is typing');
    typingEl.innerHTML = '<span></span><span></span><span></span>';
    typingRow = wrapWithAvatar(typingEl);
    messages.appendChild(typingRow);
    scrollToEnd();
  }

  function hideTyping() {
    if (typingEl) {
      typingRow.remove();
      typingRow = null;
      typingEl = null;
    }
  }

  // Asks her mind for a reply. Always resolves: with the reply text, or null on any failure.
  function requestReply(payload) {
    var controller = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = setTimeout(function () {
      if (controller) controller.abort();
    }, REQUEST_TIMEOUT_MS);

    return Promise.resolve()
      .then(function () {
        return fetch(API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: payload,
          signal: controller ? controller.signal : undefined
        });
      })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (data) {
        var reply = data && typeof data.reply === 'string' ? data.reply.trim() : '';
        return reply || null;
      })
      .catch(function () {
        return null;
      })
      .then(function (reply) {
        clearTimeout(timer);
        return reply;
      });
  }

  function finishReply(reply) {
    busy = false;
    hideTyping();
    if (reply) {
      addMessage(reply, 'elisa');
    } else {
      // The failure line is shown but not stored, so it never becomes part of her memory.
      addMessage(FAILURE_REPLY, 'elisa', false);
    }
    if (dirty) respond();
  }

  function respond() {
    busy = true;
    dirty = false;
    showTyping();

    var started = Date.now();
    var payload = JSON.stringify({
      messages: conversation.map(function (m) {
        return { role: m.role, content: '[' + m.time.toLocaleDateString([], { weekday: 'long' }) + ' ' + formatTime(m.time) + '] ' + m.text };
      })
    });

    requestReply(payload).then(function (reply) {
      var elapsed = Date.now() - started;
      var hold = 0;
      if (elapsed < MIN_HOLD_MS) {
        var target = MIN_HOLD_MS + Math.random() * (MAX_HOLD_MS - MIN_HOLD_MS);
        hold = target - elapsed;
      }
      setTimeout(function () {
        finishReply(reply);
      }, hold);
    });
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var text = input.value.trim();
    if (!text) return;
    input.value = '';
    hideTyping();
    addMessage(text, 'user');
    if (busy) {
      // She is already thinking. Answer the newer messages once she finishes.
      dirty = true;
      showTyping();
    } else {
      respond();
    }
    input.focus();
  });

  if (!restoreHistory()) {
    addMessage(greeting(), 'elisa');
  } else {
    // A quick refresh stays silent. After a real absence she speaks first.
    var lastTime = conversation[conversation.length - 1].time;
    if (Date.now() - lastTime.getTime() >= RETURN_AFTER_MS) {
      addMessage(returnGreeting(lastTime), 'elisa');
    }
  }
})();

/* Ambient embers and ripples */
(function () {
  'use strict';

  var canvas = document.getElementById('ambient');
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext('2d');

  var COUNT = 35;
  var PULL_RADIUS = 180;
  var MAX_RIPPLES = 5;
  var RIPPLE_LIFE = 1800;

  var mq = window.matchMedia('(prefers-reduced-motion: reduce)');
  var reduced = mq.matches;

  var w = 0, h = 0;
  var embers = [];
  var ripples = [];
  var pointer = { x: 0, y: 0, until: 0, lastRipple: 0, lastX: -999, lastY: -999 };
  var raf = 0;
  var last = 0;
  var time = 0;

  var sprites = [
    makeSprite('255,178,96'),
    makeSprite('255,150,110'),
    makeSprite('232,120,128')
  ];

  function makeSprite(rgb) {
    var c = document.createElement('canvas');
    c.width = c.height = 48;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(24, 24, 0, 24, 24, 24);
    grad.addColorStop(0, 'rgba(' + rgb + ',1)');
    grad.addColorStop(0.2, 'rgba(' + rgb + ',0.7)');
    grad.addColorStop(0.5, 'rgba(' + rgb + ',0.18)');
    grad.addColorStop(1, 'rgba(' + rgb + ',0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 48, 48);
    return c;
  }

  function makeEmber() {
    return {
      x0: Math.random() * w,
      y: Math.random() * h,
      size: 2 + Math.random() * 3,
      speed: 8 + Math.random() * 14,
      alpha: 0.18 + Math.random() * 0.22,
      amp: 8 + Math.random() * 16,
      freq: 0.3 + Math.random() * 0.5,
      tf: 0.5 + Math.random() * 0.8,
      phase: Math.random() * 6.283,
      sprite: sprites[Math.floor(Math.random() * sprites.length)],
      vx: 0,
      vy: 0,
      x: 0
    };
  }

  function resize() {
    var nw = window.innerWidth;
    var nh = window.innerHeight;
    if (nw === w && nh === h) return;
    var sx = w ? nw / w : 1;
    var sy = h ? nh / h : 1;
    w = nw;
    h = nh;
    canvas.width = w;
    canvas.height = h;
    if (!embers.length) {
      for (var i = 0; i < COUNT; i++) embers.push(makeEmber());
    } else {
      for (var j = 0; j < embers.length; j++) {
        embers[j].x0 *= sx;
        embers[j].y *= sy;
      }
    }
    if (reduced || document.hidden) drawStatic();
  }

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }

  function drawEmbers(animate) {
    for (var i = 0; i < embers.length; i++) {
      var e = embers[i];
      e.x = e.x0 + (animate ? Math.sin(time * e.freq + e.phase) * e.amp : 0);
      var fade = clamp01(Math.min(e.y, h - e.y) / 80);
      var tw = animate ? 0.75 + 0.25 * Math.sin(time * e.tf + e.phase) : 1;
      var a = e.alpha * fade * tw;
      if (a < 0.01) continue;
      var s = e.size * 5;
      ctx.globalAlpha = a;
      ctx.drawImage(e.sprite, e.x - s / 2, e.y - s / 2, s, s);
    }
    ctx.globalAlpha = 1;
  }

  function drawRipples(now) {
    for (var i = ripples.length - 1; i >= 0; i--) {
      var r = ripples[i];
      var p = (now - r.t0) / RIPPLE_LIFE;
      if (p >= 1) { ripples.splice(i, 1); continue; }
      var ease = 1 - Math.pow(1 - p, 3);
      var radius = 8 + ease * 90;
      var a = 0.2 * Math.pow(1 - p, 2);
      ctx.beginPath();
      ctx.arc(r.x, r.y, radius, 0, 6.2832);
      ctx.strokeStyle = 'rgba(255,176,120,' + (a * 0.45).toFixed(3) + ')';
      ctx.lineWidth = 8;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,200,150,' + a.toFixed(3) + ')';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }

  function drawStatic() {
    ctx.clearRect(0, 0, w, h);
    drawEmbers(false);
  }

  function update(dt, now) {
    var pulling = now < pointer.until;
    for (var i = 0; i < embers.length; i++) {
      var e = embers[i];
      e.y -= e.speed * dt;

      if (pulling) {
        var dx = pointer.x - e.x;
        var dy = pointer.y - e.y;
        var d = Math.sqrt(dx * dx + dy * dy);
        if (d < PULL_RADIUS && d > 1) {
          var f = (1 - d / PULL_RADIUS) * 60 * dt;
          e.vx += (dx / d) * f;
          e.vy += (dy / d) * f;
        }
      }
      var damp = 1 - Math.min(1.5 * dt, 1);
      e.vx *= damp;
      e.vy *= damp;
      if (e.vx > 30) e.vx = 30; else if (e.vx < -30) e.vx = -30;
      if (e.vy > 30) e.vy = 30; else if (e.vy < -30) e.vy = -30;
      e.x0 += e.vx * dt;
      e.y += e.vy * dt;

      if (e.y < -10 || e.y > h + 20) {
        e.y = e.y < 0 ? h + 10 : -10;
        e.x0 = Math.random() * w;
        e.vx = e.vy = 0;
      }
      if (e.x0 < -30) e.x0 = w + 30;
      else if (e.x0 > w + 30) e.x0 = -30;
    }
  }

  function frame(now) {
    raf = requestAnimationFrame(frame);
    var dt = Math.min((now - last) / 1000, 0.05);
    last = now;
    time += dt;
    update(dt, now);
    ctx.clearRect(0, 0, w, h);
    drawEmbers(true);
    drawRipples(now);
  }

  function start() {
    if (raf || reduced || document.hidden) return;
    last = performance.now();
    raf = requestAnimationFrame(frame);
  }

  function stop() {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
  }

  function addRipple(x, y, now) {
    if (ripples.length >= MAX_RIPPLES) ripples.shift();
    ripples.push({ x: x, y: y, t0: now });
    pointer.lastRipple = now;
    pointer.lastX = x;
    pointer.lastY = y;
  }

  function onDown(ev) {
    if (reduced) return;
    var now = performance.now();
    pointer.x = ev.clientX;
    pointer.y = ev.clientY;
    pointer.until = now + 2000;
    addRipple(ev.clientX, ev.clientY, now);
  }

  function onMove(ev) {
    if (reduced) return;
    var now = performance.now();
    pointer.x = ev.clientX;
    pointer.y = ev.clientY;
    pointer.until = now + 1200;
    var dx = ev.clientX - pointer.lastX;
    var dy = ev.clientY - pointer.lastY;
    if (now - pointer.lastRipple > 500 && dx * dx + dy * dy > 2500) {
      addRipple(ev.clientX, ev.clientY, now);
    }
  }

  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('resize', resize);

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) stop(); else start();
  });

  function onMotionChange() {
    reduced = mq.matches;
    if (reduced) {
      stop();
      ripples.length = 0;
      drawStatic();
    } else {
      start();
    }
  }
  if (mq.addEventListener) mq.addEventListener('change', onMotionChange);
  else if (mq.addListener) mq.addListener(onMotionChange);

  resize();
  if (reduced) drawStatic(); else start();
})();
