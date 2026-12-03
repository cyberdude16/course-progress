(function () {
  'use strict';

  /* ======================================================================
     Constants & element references
     ====================================================================== */
  const KEY = 'syllabus.courses.v1';
  const TIME_KEY = 'syllabus.updatedAt.v1';
  const PREFS_KEY = 'syllabus.prefs.v1';
  const DIAL_CIRC = 2 * Math.PI * 50;
  const RESEND_COOLDOWN_S = 60;
  const MAX_BULK_TOPICS = 200;

  const $ = function (id) { return document.getElementById(id); };
  const root = document.documentElement;

  const list = $('course-list');
  const search = $('search');
  const syncEl = $('sync-status');
  const menuEl = $('menu');
  const appShell = $('app-shell');
  const authGate = $('auth-gate');
  const importFile = $('import-file');
  const newDialog = $('new-course-dialog');
  const accountDialog = $('account-dialog');
  const confirmDialog = $('confirm-dialog');

  const ICON_PATHS = {
    plus: '<path d="M12 5v14M5 12h14"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    chevron: '<path d="M6 9l6 6 6-6"/>',
    more: '<circle cx="5" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="19" cy="12" r="1.4" fill="currentColor"/>',
    pencil: '<path d="M4 20l1-4.5L15.5 5a2.1 2.1 0 0 1 3 3L8 18.5z"/><path d="M13.5 7l3 3"/>',
    up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
    trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/>',
    checkAll: '<path d="M2 12.5l4.5 4.5L16 7.5"/><path d="M12 16l1 1 9.5-9.5"/>',
    reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    rows: '<path d="M3 6h18M3 12h18M3 18h18"/>',
    download: '<path d="M12 3v12M7 10l5 5 5-5M5 21h14"/>',
    upload: '<path d="M12 21V9M7 14l5-5 5 5M5 3h14"/>',
    install: '<rect x="6" y="2" width="12" height="20" rx="2"/><path d="M12 7v7M9 11l3 3 3-3"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>'
  };

  function icon(name) {
    return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON_PATHS[name] + '</svg>';
  }

  /* ======================================================================
     State
     ====================================================================== */
  let courses = loadCourses();
  let prefs = loadPrefs();
  let updatedAt = Number(safeGet(TIME_KEY)) || 0;
  let sessionEmail = '';
  let authNotice = '';
  let saveTimer = null;
  let pushing = false;
  let pushQueued = false;
  let undoSnapshot = null;
  let installPrompt = null;
  let firstRender = true;

  /* ======================================================================
     Helpers
     ====================================================================== */
  function safeGet(key) { try { return localStorage.getItem(key); } catch (e) { return null; } }
  function safeSet(key, value) { try { localStorage.setItem(key, value); return true; } catch (e) { return false; } }

  function uid() {
    if (window.crypto && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
    return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function esc(value) {
    return String(value).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }

  function cssEscape(value) {
    return window.CSS && CSS.escape ? CSS.escape(value) : String(value).replace(/["\\]/g, '\\$&');
  }

  function splitLines(text) {
    return String(text || '')
      .split(/\r?\n/)
      .map(function (line) { return line.replace(/^\s*(?:[-*•–]|\d+[.)])\s+/, '').trim(); })
      .filter(Boolean)
      .slice(0, MAX_BULK_TOPICS)
      .map(function (line) { return line.slice(0, 120); });
  }

  function normalize(data) {
    const source = Array.isArray(data) ? data : (data && Array.isArray(data.courses) ? data.courses : []);
    return source.map(function (course) {
      const topics = Array.isArray(course.topics) ? course.topics : [];
      return {
        id: uid(),
        title: String(course.title || 'Untitled course').slice(0, 100),
        collapsed: Boolean(course.collapsed),
        topics: topics.map(function (topic) {
          return { id: uid(), title: String(topic.title || 'Untitled topic').slice(0, 120), done: Boolean(topic.done) };
        })
      };
    });
  }

  function loadCourses() {
    try {
      const raw = safeGet(KEY);
      return raw ? normalize(JSON.parse(raw)) : [];
    } catch (e) {
      return [];
    }
  }

  function loadPrefs() {
    try {
      const saved = JSON.parse(safeGet(PREFS_KEY) || '{}');
      return {
        theme: ['light', 'dark'].indexOf(saved.theme) >= 0 ? saved.theme : 'system',
        density: saved.density === 'compact' ? 'compact' : 'comfortable',
        filter: ['all', 'todo', 'done'].indexOf(saved.filter) >= 0 ? saved.filter : 'all'
      };
    } catch (e) {
      return { theme: 'system', density: 'comfortable', filter: 'all' };
    }
  }

  function savePrefs() { safeSet(PREFS_KEY, JSON.stringify(prefs)); }

  function findCourse(id) { return courses.find(function (c) { return c.id === id; }); }
  function findTopic(course, id) { return course ? course.topics.find(function (t) { return t.id === id; }) : null; }
  function doneCount(course) { return course.topics.filter(function (t) { return t.done; }).length; }
  function percent(done, total) { return total ? Math.round(done / total * 100) : 0; }
  function isComplete(course) { return course.topics.length > 0 && doneCount(course) === course.topics.length; }

  function totals() {
    let all = 0, done = 0, complete = 0;
    courses.forEach(function (c) {
      const d = doneCount(c);
      all += c.topics.length;
      done += d;
      if (c.topics.length && d === c.topics.length) complete++;
    });
    return { all: all, done: done, left: all - done, complete: complete, percent: percent(done, all) };
  }

  /* ======================================================================
     Persistence & sync
     ====================================================================== */
  function saveLocal() {
    const ok = safeSet(KEY, JSON.stringify(courses)) && safeSet(TIME_KEY, String(updatedAt));
    if (!ok) toast('Couldn’t save in this browser — storage may be full');
  }

  function touch() {
    updatedAt = Date.now();
    saveLocal();
    scheduleSync();
  }

  function setSync(name) {
    const labels = { offline: 'Offline', saving: 'Saving…', synced: 'Saved' };
    const titles = {
      offline: 'Offline — changes are saved on this device and will sync when you reconnect',
      saving: 'Saving your changes…',
      synced: 'All changes saved to the cloud'
    };
    syncEl.className = 'sync ' + name;
    syncEl.title = titles[name];
    syncEl.querySelector('.sync-label').textContent = labels[name];
  }

  async function pushSync() {
    if (!sessionEmail) return;
    if (pushing) { pushQueued = true; return; }
    if (!navigator.onLine) { setSync('offline'); return; }
    pushing = true;
    setSync('saving');
    try {
      const response = await fetch('/api/progress', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ courses: courses, updatedAt: updatedAt })
      });
      if (response.status === 401) { showGate({ message: 'Your session expired. Request a new sign-in link to continue — your changes are saved on this device.', kind: 'error' }); return; }
      if (!response.ok) throw new Error('sync failed');
      setSync('synced');
    } catch (e) {
      setSync('offline');
    } finally {
      pushing = false;
      if (pushQueued) { pushQueued = false; pushSync(); }
    }
  }

  function scheduleSync() {
    if (!sessionEmail) return;
    setSync('saving');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(pushSync, 600);
  }

  async function loadProgress() {
    try {
      const response = await fetch('/api/progress', { cache: 'no-store' });
      if (response.status === 401) { showGate({ message: 'Your session expired. Request a new sign-in link.', kind: 'error' }); return; }
      if (!response.ok) throw new Error('sync unavailable');
      const remote = await response.json();
      if (remote.updatedAt > updatedAt) {
        courses = normalize(remote.courses);
        updatedAt = remote.updatedAt;
        saveLocal();
        render();
      } else if (!remote.updatedAt && courses.length) {
        await pushSync();
      } else if (remote.updatedAt < updatedAt) {
        await pushSync();
      }
      setSync('synced');
    } catch (e) {
      setSync('offline');
    }
  }

  window.addEventListener('online', function () { if (sessionEmail) pushSync(); });
  window.addEventListener('offline', function () { setSync('offline'); });

  /* ======================================================================
     Auth gate
     ====================================================================== */
  const gate = {
    checking: $('gate-checking'),
    signin: $('gate-signin'),
    sent: $('gate-sent'),
    form: $('gate-form'),
    email: $('gate-email'),
    emailError: $('gate-email-error'),
    submit: $('gate-submit'),
    alert: $('gate-alert'),
    retry: $('gate-retry'),
    sentEmail: $('gate-sent-email'),
    resend: $('gate-resend'),
    change: $('gate-change')
  };
  let lastRequestedEmail = '';
  let cooldownTimer = null;

  function gateStep(name) {
    gate.checking.hidden = name !== 'checking';
    gate.signin.hidden = name !== 'signin';
    gate.sent.hidden = name !== 'sent';
  }

  function setGateAlert(message, kind) {
    if (!message) { gate.alert.hidden = true; gate.alert.innerHTML = ''; return; }
    gate.alert.className = 'alert ' + (kind === 'ok' ? 'alert-ok' : 'alert-error');
    gate.alert.innerHTML = icon(kind === 'ok' ? 'info' : 'alert') + '<span>' + esc(message) + '</span>';
    gate.alert.hidden = false;
  }

  function showGate(opts) {
    opts = opts || {};
    sessionEmail = '';
    clearTimeout(saveTimer);
    closeMenu(false);
    if (accountDialog.open) accountDialog.close();
    if (newDialog.open) newDialog.close();
    appShell.hidden = true;
    authGate.hidden = false;
    gateStep('signin');
    setGateAlert(opts.message, opts.kind);
    gate.retry.hidden = !opts.retry;
    gate.form.hidden = Boolean(opts.retry);
    if (!opts.retry) gate.email.focus();
    else gate.retry.focus();
  }

  function showApp() {
    authGate.hidden = true;
    appShell.hidden = false;
    const initial = (sessionEmail || '?').trim().charAt(0) || '?';
    $('avatar-initial').textContent = initial;
    $('account-avatar').textContent = initial;
  }

  function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }

  function setFieldError(input, errorEl, message) {
    errorEl.textContent = message || '';
    if (message) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }

  async function requestLink(email) {
    const response = await fetch('/api/auth/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: email })
    });
    if (!response.ok) throw new Error('request failed');
  }

  function startCooldown() {
    let left = RESEND_COOLDOWN_S;
    clearInterval(cooldownTimer);
    gate.resend.disabled = true;
    gate.resend.textContent = 'Resend link in ' + left + 's';
    cooldownTimer = setInterval(function () {
      left--;
      if (left <= 0) {
        clearInterval(cooldownTimer);
        gate.resend.disabled = false;
        gate.resend.textContent = 'Resend link';
      } else {
        gate.resend.textContent = 'Resend link in ' + left + 's';
      }
    }, 1000);
  }

  gate.email.addEventListener('input', function () {
    if (gate.email.getAttribute('aria-invalid')) setFieldError(gate.email, gate.emailError, '');
  });

  gate.form.addEventListener('submit', async function (event) {
    event.preventDefault();
    const email = gate.email.value.trim();
    if (!email) { setFieldError(gate.email, gate.emailError, 'Enter your email address.'); gate.email.focus(); return; }
    if (!validEmail(email)) { setFieldError(gate.email, gate.emailError, 'That doesn’t look like a valid email address.'); gate.email.focus(); return; }
    setFieldError(gate.email, gate.emailError, '');
    setGateAlert('');
    gate.submit.disabled = true;
    gate.submit.innerHTML = '<span class="spinner" aria-hidden="true"></span>Sending link…';
    try {
      await requestLink(email);
      lastRequestedEmail = email;
      gate.sentEmail.textContent = email;
      gateStep('sent');
      startCooldown();
      $('gate-sent-title').focus();
    } catch (e) {
      setGateAlert('We couldn’t send the link. Check your connection and try again.', 'error');
    } finally {
      gate.submit.disabled = false;
      gate.submit.textContent = 'Email me a sign-in link';
    }
  });

  gate.resend.addEventListener('click', async function () {
    gate.resend.disabled = true;
    gate.resend.innerHTML = '<span class="spinner" aria-hidden="true"></span>Sending…';
    try {
      await requestLink(lastRequestedEmail);
      toast('A new link is on its way');
      startCooldown();
    } catch (e) {
      toast('Couldn’t resend — check your connection');
      gate.resend.disabled = false;
      gate.resend.textContent = 'Resend link';
    }
  });

  gate.change.addEventListener('click', function () {
    clearInterval(cooldownTimer);
    gateStep('signin');
    setGateAlert('');
    gate.email.select();
    gate.email.focus();
  });

  gate.retry.addEventListener('click', function () { initAuth(); });

  async function initAuth() {
    authGate.hidden = false;
    appShell.hidden = true;
    gateStep('checking');
    try {
      const auth = await fetch('/api/auth/me', { cache: 'no-store' });
      if (auth.status === 401) {
        const message = authNotice === 'expired'
          ? 'That sign-in link has expired. Request a new one below.'
          : (authNotice === 'error' ? 'That sign-in link couldn’t be used. Request a new one below.' : '');
        showGate({ message: message, kind: 'error' });
        return;
      }
      if (!auth.ok) throw new Error('auth unavailable');
      const me = await auth.json();
      if (!me || !me.email) { showGate(); return; }
      sessionEmail = me.email;
      showApp();
      if (authNotice === 'success') toast('You’re signed in');
      authNotice = '';
      await loadProgress();
    } catch (e) {
      showGate({ message: 'We couldn’t reach the server. Check your connection and try again.', kind: 'error', retry: true });
      setSync('offline');
    }
  }

  /* ======================================================================
     Toast & undo
     ====================================================================== */
  const toastEl = $('toast');
  const toastMsg = $('toast-msg');
  const toastAction = $('toast-action');
  let toastTimer = null;
  let toastHandler = null;
  let toastDuration = 0;

  function hideToast() {
    toastEl.classList.remove('show');
    toastHandler = null;
  }

  function toast(message, opts) {
    opts = opts || {};
    toastMsg.textContent = message;
    toastHandler = opts.onAction || null;
    toastAction.hidden = !opts.action;
    toastAction.textContent = opts.action || '';
    toastEl.classList.toggle('has-action', Boolean(opts.action));
    toastEl.classList.add('show');
    toastDuration = opts.action ? 6500 : 3000;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(hideToast, toastDuration);
  }

  toastAction.addEventListener('click', function () {
    const handler = toastHandler;
    hideToast();
    if (handler) handler();
  });
  toastEl.addEventListener('mouseenter', function () { clearTimeout(toastTimer); });
  toastEl.addEventListener('mouseleave', function () {
    if (toastEl.classList.contains('show')) toastTimer = setTimeout(hideToast, 2000);
  });
  toastEl.addEventListener('focusin', function () { clearTimeout(toastTimer); });

  /** Run a change that can be undone from the toast (or Ctrl/Cmd+Z). */
  function undoable(message, mutate, renderOpts) {
    const before = JSON.stringify(courses);
    mutate();
    undoSnapshot = before;
    touch();
    render(renderOpts);
    toast(message, { action: 'Undo', onAction: undo });
  }

  function undo() {
    if (!undoSnapshot) return;
    courses = JSON.parse(undoSnapshot);
    undoSnapshot = null;
    hideToast();
    touch();
    render();
    toast('Change undone');
  }

  /* ======================================================================
     Theme & view preferences
     ====================================================================== */
  const darkQuery = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

  function resolvedTheme() {
    if (prefs.theme === 'system') return darkQuery && darkQuery.matches ? 'dark' : 'light';
    return prefs.theme;
  }

  function applyView() {
    const theme = resolvedTheme();
    root.dataset.theme = theme;
    root.classList.toggle('compact', prefs.density === 'compact');
    $('theme-color').setAttribute('content', theme === 'dark' ? '#0B110E' : '#F5F7F6');
    document.querySelectorAll('.segmented button').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.filter === prefs.filter));
    });
  }

  if (darkQuery) {
    const onScheme = function () { if (prefs.theme === 'system') applyView(); };
    if (darkQuery.addEventListener) darkQuery.addEventListener('change', onScheme);
    else if (darkQuery.addListener) darkQuery.addListener(onScheme);
  }

  /* ======================================================================
     Rendering
     ====================================================================== */
  function topicRow(course, topic) {
    const cid = esc(course.id), tid = esc(topic.id);
    return '<li class="topic' + (topic.done ? ' is-done' : '') + '" data-topic-row="' + tid + '">' +
      '<label class="topic-check">' +
        '<input type="checkbox" class="checkbox" data-course="' + cid + '" data-topic="' + tid + '" data-focus="cb-' + tid + '"' + (topic.done ? ' checked' : '') + '>' +
        '<span class="topic-text">' + esc(topic.title) + '</span>' +
      '</label>' +
      '<button type="button" class="icon-btn topic-more" data-action="topic-menu" data-course="' + cid + '" data-topic="' + tid + '" data-focus="tm-' + tid + '" aria-haspopup="menu" aria-expanded="false" aria-label="Options for topic: ' + esc(topic.title) + '">' + icon('more') + '</button>' +
    '</li>';
  }

  function courseCard(course) {
    const cid = esc(course.id);
    const total = course.topics.length;
    const done = doneCount(course);
    const pct = percent(done, total);
    const complete = total > 0 && done === total;
    const meta = complete
      ? '<span class="badge-complete">' + icon('check') + 'Complete</span>'
      : (total ? '<span>' + done + '/' + total + '</span><span class="pct" aria-hidden="true">· ' + pct + '%</span>' : '<span>No topics</span>');

    return '<article class="course' + (course.collapsed ? ' collapsed' : '') + (complete ? ' complete' : '') + '" data-course="' + cid + '" aria-labelledby="title-' + cid + '">' +
      '<div class="course-head">' +
        '<h3 class="course-heading">' +
          '<button type="button" class="course-toggle" data-action="toggle-collapse" data-course="' + cid + '" data-focus="tg-' + cid + '" aria-expanded="' + String(!course.collapsed) + '" aria-controls="body-' + cid + '">' +
            '<span class="chev">' + icon('chevron') + '</span>' +
            '<span class="course-title" id="title-' + cid + '">' + esc(course.title) + '</span>' +
          '</button>' +
        '</h3>' +
        '<span class="course-meta">' + meta + '</span>' +
        '<button type="button" class="icon-btn" data-action="course-menu" data-course="' + cid + '" data-focus="cm-' + cid + '" aria-haspopup="menu" aria-expanded="false" aria-label="Options for course: ' + esc(course.title) + '">' + icon('more') + '</button>' +
      '</div>' +
      '<div class="progress" role="progressbar" aria-label="' + esc(course.title) + ' progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + pct + '" aria-valuetext="' + done + ' of ' + total + ' topics done"><span style="width:' + pct + '%"></span></div>' +
      '<div class="course-body" id="body-' + cid + '"' + (course.collapsed ? ' hidden' : '') + '>' +
        (total ? '<ul class="topics">' + course.topics.map(function (t) { return topicRow(course, t); }).join('') + '</ul>' : '<p class="no-topics">No topics yet. Add the first one below, or paste a list.</p>') +
        '<p class="no-results-inline" hidden>No topics match your search.</p>' +
        '<form class="add-topic" data-action="add-topic" data-course="' + cid + '">' +
          icon('plus') +
          '<input type="text" name="topic" maxlength="2000" placeholder="Add a topic" aria-label="Add a topic to ' + esc(course.title) + '" data-focus="add-' + cid + '" autocomplete="off" enterkeyhint="done">' +
          '<button type="submit" class="btn btn-primary btn-sm">Add</button>' +
        '</form>' +
      '</div>' +
    '</article>';
  }

  function renderOverview() {
    const t = totals();
    $('overall-pct').textContent = t.percent;
    $('dial').setAttribute('aria-label', t.percent + '% of all topics complete');
    const fill = $('dial-fill');
    fill.style.strokeDasharray = DIAL_CIRC.toFixed(2);
    fill.style.strokeDashoffset = (DIAL_CIRC * (1 - t.percent / 100)).toFixed(2);
    fill.style.opacity = t.percent ? '1' : '0';

    $('overview-headline').textContent = t.done + ' of ' + plural(t.all, 'topic') + ' done';
    $('stat-done').textContent = t.done;
    $('stat-left').textContent = t.left;
    $('stat-courses').textContent = t.complete + '/' + courses.length;

    let message;
    if (!courses.length) message = 'Create a course to begin.';
    else if (!t.all) message = 'Add topics to your courses to start tracking.';
    else if (t.percent === 100) message = 'Everything’s done. Brilliant work!';
    else if (t.done === 0) message = 'Tick off your first topic to get going.';
    else if (t.percent < 50) message = 'Good start — keep the momentum going.';
    else if (t.percent < 80) message = 'Over halfway there. Keep it up!';
    else message = 'Nearly there — just ' + plural(t.left, 'topic') + ' to go.';
    $('overview-message').textContent = message;

    $('course-count').textContent = courses.length;
    $('count-all').textContent = t.all;
    $('count-todo').textContent = t.left;
    $('count-done').textContent = t.done;
    $('empty').hidden = courses.length > 0;
    $('toolbar').hidden = courses.length === 0;
    const toggleAll = $('toggle-all');
    toggleAll.hidden = courses.length === 0;
    toggleAll.textContent = courses.some(function (c) { return !c.collapsed; }) ? 'Collapse all' : 'Expand all';
  }

  function renderUpNext() {
    // One topic from each course first, then fill remaining slots in course order.
    const LIMIT = 5;
    const pending = courses.map(function (c) {
      return c.topics.filter(function (t) { return !t.done; }).map(function (t) { return { course: c, topic: t }; });
    });
    const items = [];
    for (let round = 0; items.length < LIMIT && pending.some(function (p) { return p.length > round; }); round++) {
      pending.forEach(function (p) { if (p[round] && items.length < LIMIT) items.push(p[round]); });
    }
    const t = totals();
    $('upnext-list').innerHTML = items.map(function (item) {
      const tid = esc(item.topic.id);
      return '<li class="upnext-item"><label>' +
        '<input type="checkbox" class="checkbox" data-course="' + esc(item.course.id) + '" data-topic="' + tid + '" data-focus="un-' + tid + '">' +
        '<span class="upnext-text"><span class="upnext-course">' + esc(item.course.title) + '</span><span class="upnext-topic">' + esc(item.topic.title) + '</span></span>' +
      '</label></li>';
    }).join('');
    $('upnext-count').textContent = t.left ? t.left + ' left' : '';
    const empty = $('upnext-empty');
    empty.hidden = items.length > 0;
    empty.textContent = t.all ? 'You’re all caught up. Nice!' : 'The next topic from each course will show here.';
  }

  function render(opts) {
    opts = opts || {};
    const active = document.activeElement;
    const focusKey = opts.focus || (active && active.dataset ? active.dataset.focus : null);
    list.classList.toggle('no-anim', !firstRender && !opts.animate);
    list.innerHTML = courses.map(courseCard).join('');
    firstRender = false;
    renderOverview();
    renderUpNext();
    applyFilters();
    if (focusKey) {
      const el = document.querySelector('[data-focus="' + cssEscape(focusKey) + '"]');
      if (el && !el.closest('[hidden]')) el.focus({ preventScroll: !opts.focus });
    }
  }

  function matchesTopic(topic, query, filter) {
    if (filter === 'todo' && topic.done) return false;
    if (filter === 'done' && !topic.done) return false;
    return !query || topic.title.toLowerCase().indexOf(query) >= 0;
  }

  function applyFilters() {
    const query = search.value.trim().toLowerCase();
    const filter = prefs.filter;
    const filtering = Boolean(query) || filter !== 'all';
    let visibleCourses = 0;

    $('search-clear').hidden = !search.value;
    $('search-kbd').hidden = Boolean(search.value);

    list.querySelectorAll('.course').forEach(function (card) {
      const course = findCourse(card.dataset.course);
      if (!course) return;
      const titleMatch = Boolean(query) && course.title.toLowerCase().indexOf(query) >= 0;
      let visibleTopics = 0;
      card.querySelectorAll('.topic').forEach(function (row) {
        const topic = findTopic(course, row.dataset.topicRow);
        const show = topic ? (titleMatch ? matchesTopic(topic, '', filter) : matchesTopic(topic, query, filter)) : false;
        row.hidden = !show;
        if (show) visibleTopics++;
      });
      const show = !filtering || visibleTopics > 0 || titleMatch;
      card.hidden = !show;
      if (show) visibleCourses++;

      // While searching, reveal matches inside collapsed courses.
      const body = card.querySelector('.course-body');
      const toggle = card.querySelector('.course-toggle');
      const expanded = query ? true : !course.collapsed;
      body.hidden = !expanded;
      card.classList.toggle('collapsed', !expanded);
      if (toggle) toggle.setAttribute('aria-expanded', String(expanded));
      const inline = card.querySelector('.no-results-inline');
      inline.hidden = !(filtering && course.topics.length && visibleTopics === 0);
      inline.textContent = filter === 'all' ? 'No topics match your search.' : (filter === 'todo' ? 'No topics left to do here.' : 'No completed topics here yet.');
    });

    const noMatches = courses.length > 0 && visibleCourses === 0;
    $('no-matches').hidden = !noMatches;
    if (noMatches) {
      if (query) {
        $('no-matches-title').textContent = 'Nothing matches “' + search.value.trim() + '”';
        $('no-matches-copy').textContent = 'Check the spelling, try a shorter search, or show all topics.';
      } else if (filter === 'todo') {
        $('no-matches-title').textContent = 'Nothing left to do';
        $('no-matches-copy').textContent = 'Every topic is ticked off. Add more topics, or show all to review.';
      } else {
        $('no-matches-title').textContent = 'No completed topics yet';
        $('no-matches-copy').textContent = 'Topics you tick off will appear here.';
      }
    }
  }

  /* ======================================================================
     Popover menu
     ====================================================================== */
  let menuTrigger = null;
  let menuItems = [];

  function openMenu(trigger, items) {
    if (menuTrigger === trigger) { closeMenu(true); return; }
    closeMenu(false);
    menuTrigger = trigger;
    menuItems = items;
    menuEl.innerHTML = items.map(function (item, i) {
      if (item.sep) return '<div class="menu-sep" role="separator"></div>';
      if (item.html) return item.html;
      const role = item.role || 'menuitem';
      const checked = role === 'menuitem' ? '' : ' aria-checked="' + String(Boolean(item.checked)) + '"';
      return '<button type="button" class="menu-item' + (item.danger ? ' danger' : '') + '" role="' + role + '"' + checked +
        ' data-index="' + i + '" tabindex="-1"' + (item.disabled ? ' disabled' : '') + '>' +
        (item.icon ? icon(item.icon) : '<span class="menu-icon-space"></span>') +
        '<span>' + esc(item.label) + '</span>' +
        (item.checked ? '<span class="menu-check">' + icon('check') + '</span>' : '') +
        (item.kbd ? '<span class="kbd menu-kbd">' + esc(item.kbd) + '</span>' : '') +
      '</button>';
    }).join('');
    if (trigger.getAttribute('aria-label')) menuEl.setAttribute('aria-label', trigger.getAttribute('aria-label'));
    menuEl.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    positionMenu(trigger);
    const first = menuEl.querySelector('.menu-item:not(:disabled)');
    if (first) first.focus();
  }

  function positionMenu(trigger) {
    const r = trigger.getBoundingClientRect();
    const w = menuEl.offsetWidth, h = menuEl.offsetHeight;
    const vw = document.documentElement.clientWidth, vh = window.innerHeight;
    let left = Math.min(Math.max(8, r.right - w), vw - w - 8);
    let top = r.bottom + 6;
    if (top + h > vh - 8 && r.top - h - 6 > 8) {
      top = r.top - h - 6;
      menuEl.style.transformOrigin = 'bottom right';
    } else {
      menuEl.style.transformOrigin = 'top right';
    }
    menuEl.style.left = left + 'px';
    menuEl.style.top = Math.max(8, top) + 'px';
  }

  function closeMenu(restoreFocus) {
    if (!menuTrigger) return;
    const trigger = menuTrigger;
    menuTrigger = null;
    menuItems = [];
    menuEl.hidden = true;
    menuEl.innerHTML = '';
    trigger.setAttribute('aria-expanded', 'false');
    if (restoreFocus && document.contains(trigger)) trigger.focus();
  }

  menuEl.addEventListener('click', function (event) {
    const btn = event.target.closest('.menu-item');
    if (!btn || btn.disabled) return;
    const item = menuItems[Number(btn.dataset.index)];
    closeMenu(true);
    if (item && item.run) item.run();
  });

  menuEl.addEventListener('keydown', function (event) {
    const items = Array.prototype.slice.call(menuEl.querySelectorAll('.menu-item:not(:disabled)'));
    const index = items.indexOf(document.activeElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const next = event.key === 'ArrowDown' ? (index + 1) % items.length : (index - 1 + items.length) % items.length;
      items[next].focus();
    } else if (event.key === 'Home') { event.preventDefault(); items[0].focus(); }
    else if (event.key === 'End') { event.preventDefault(); items[items.length - 1].focus(); }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true); }
    else if (event.key === 'Tab') { closeMenu(false); }
  });

  document.addEventListener('pointerdown', function (event) {
    if (menuTrigger && !menuEl.contains(event.target) && !menuTrigger.contains(event.target)) closeMenu(false);
  });
  window.addEventListener('resize', function () { closeMenu(false); });
  window.addEventListener('scroll', function () { closeMenu(false); }, { passive: true });

  function courseMenuItems(course) {
    const index = courses.indexOf(course);
    const done = doneCount(course);
    return [
      { label: 'Rename', icon: 'pencil', run: function () { startCourseRename(course); } },
      { label: 'Add topics…', icon: 'plus', run: function () { course.collapsed = false; touch(); render({ focus: 'add-' + course.id }); } },
      { sep: true },
      { label: 'Move up', icon: 'up', disabled: index === 0, run: function () { moveItem(courses, course.id, -1); touch(); render({ focus: 'cm-' + course.id }); } },
      { label: 'Move down', icon: 'down', disabled: index === courses.length - 1, run: function () { moveItem(courses, course.id, 1); touch(); render({ focus: 'cm-' + course.id }); } },
      { sep: true },
      { label: 'Mark all done', icon: 'checkAll', disabled: !course.topics.length || done === course.topics.length, run: function () {
        undoable('Marked all topics in “' + course.title + '” done', function () { course.topics.forEach(function (t) { t.done = true; }); }, { focus: 'cm-' + course.id });
      } },
      { label: 'Reset progress', icon: 'reset', disabled: done === 0, run: function () {
        undoable('Reset progress for “' + course.title + '”', function () { course.topics.forEach(function (t) { t.done = false; }); }, { focus: 'cm-' + course.id });
      } },
      { sep: true },
      { label: 'Delete course', icon: 'trash', danger: true, run: function () { deleteCourse(course); } }
    ];
  }

  function topicMenuItems(course, topic) {
    const index = course.topics.indexOf(topic);
    return [
      { label: 'Edit', icon: 'pencil', run: function () { startTopicRename(course, topic); } },
      { label: 'Move up', icon: 'up', disabled: index === 0, run: function () { moveItem(course.topics, topic.id, -1); touch(); render({ focus: 'tm-' + topic.id }); } },
      { label: 'Move down', icon: 'down', disabled: index === course.topics.length - 1, run: function () { moveItem(course.topics, topic.id, 1); touch(); render({ focus: 'tm-' + topic.id }); } },
      { sep: true },
      { label: 'Delete topic', icon: 'trash', danger: true, run: function () { deleteTopic(course, topic); } }
    ];
  }

  function accountMenuItems() {
    const items = [
      { html: '<div class="menu-account"><strong>Signed in</strong><span>' + esc(sessionEmail) + '</span></div>' },
      { sep: true },
      { label: 'Account & reminders', icon: 'bell', run: openAccount },
      { sep: true },
      { html: '<div class="menu-heading">Appearance</div>' },
      { label: 'System', icon: 'monitor', role: 'menuitemradio', checked: prefs.theme === 'system', run: function () { setTheme('system'); } },
      { label: 'Light', icon: 'sun', role: 'menuitemradio', checked: prefs.theme === 'light', run: function () { setTheme('light'); } },
      { label: 'Dark', icon: 'moon', role: 'menuitemradio', checked: prefs.theme === 'dark', run: function () { setTheme('dark'); } },
      { label: 'Compact rows', icon: 'rows', role: 'menuitemcheckbox', checked: prefs.density === 'compact', run: function () {
        prefs.density = prefs.density === 'compact' ? 'comfortable' : 'compact';
        savePrefs();
        applyView();
      } },
      { sep: true },
      { label: 'Export backup', icon: 'download', disabled: !courses.length, run: exportData },
      { label: 'Import backup…', icon: 'upload', run: function () { importFile.click(); } }
    ];
    if (installPrompt || !isStandalone()) items.push({ label: 'Install app', icon: 'install', run: installApp });
    items.push({ sep: true }, { label: 'Sign out', icon: 'logout', run: signOut });
    return items;
  }

  function setTheme(theme) {
    prefs.theme = theme;
    savePrefs();
    applyView();
  }

  /* ======================================================================
     Course & topic actions
     ====================================================================== */
  function moveItem(items, id, direction) {
    const index = items.findIndex(function (item) { return item.id === id; });
    const target = index + direction;
    if (index < 0 || target < 0 || target >= items.length) return false;
    items.splice(target, 0, items.splice(index, 1)[0]);
    return true;
  }

  function deleteCourse(course) {
    const index = courses.indexOf(course);
    const neighbour = courses[index + 1] || courses[index - 1];
    undoable('Deleted “' + course.title + '”', function () {
      courses = courses.filter(function (c) { return c.id !== course.id; });
    }, { focus: neighbour ? 'tg-' + neighbour.id : null });
    if (!neighbour) $('new-course-btn').focus();
  }

  function deleteTopic(course, topic) {
    const index = course.topics.indexOf(topic);
    const neighbour = course.topics[index + 1] || course.topics[index - 1];
    undoable('Deleted topic “' + topic.title + '”', function () {
      course.topics = course.topics.filter(function (t) { return t.id !== topic.id; });
    }, { focus: neighbour ? 'cb-' + neighbour.id : 'add-' + course.id });
  }

  function editInline(input, original, commit, focusAfter) {
    let finished = false;
    function finish(save) {
      if (finished) return;
      finished = true;
      const value = input.value.trim();
      if (save && value && value !== original) { commit(value); touch(); }
      render({ focus: focusAfter });
    }
    input.focus();
    input.select();
    input.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
      else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); finish(false); }
    });
    input.addEventListener('blur', function () { finish(true); });
  }

  function makeInput(value, label, max) {
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'rename-input';
    input.maxLength = max;
    input.value = value;
    input.setAttribute('aria-label', label);
    return input;
  }

  function cardFor(courseId) { return list.querySelector('.course[data-course="' + cssEscape(courseId) + '"]'); }

  function startCourseRename(course) {
    const card = cardFor(course.id);
    if (!card) return;
    const heading = card.querySelector('.course-heading');
    const input = makeInput(course.title, 'Course name', 100);
    heading.innerHTML = '';
    heading.appendChild(input);
    editInline(input, course.title, function (value) { course.title = value; }, 'tg-' + course.id);
  }

  function startTopicRename(course, topic) {
    const card = cardFor(course.id);
    const row = card && card.querySelector('.topic[data-topic-row="' + cssEscape(topic.id) + '"]');
    if (!row) return;
    if (course.collapsed) { course.collapsed = false; touch(); render(); return startTopicRename(course, topic); }
    const label = row.querySelector('.topic-check');
    const input = makeInput(topic.title, 'Topic name', 120);
    label.replaceWith(input);
    editInline(input, topic.title, function (value) { topic.title = value; }, 'cb-' + topic.id);
  }

  function addTopics(course, titles) {
    titles.forEach(function (title) { course.topics.push({ id: uid(), title: title, done: false }); });
    course.collapsed = false;
    touch();
    render({ focus: 'add-' + course.id });
    if (titles.length > 1) toast('Added ' + plural(titles.length, 'topic') + ' to “' + course.title + '”');
  }

  function toggleTopic(course, topic, done) {
    const wasComplete = isComplete(course);
    topic.done = done;
    touch();
    return !wasComplete && isComplete(course);
  }

  /* --- Course list events --- */
  list.addEventListener('submit', function (event) {
    const form = event.target.closest('form[data-action="add-topic"]');
    if (!form) return;
    event.preventDefault();
    const course = findCourse(form.dataset.course);
    const titles = splitLines(form.elements.topic.value);
    if (!course || !titles.length) { form.elements.topic.focus(); return; }
    addTopics(course, titles);
  });

  list.addEventListener('input', function (event) {
    const form = event.target.closest('form.add-topic');
    if (form) form.classList.toggle('has-value', Boolean(event.target.value));
  });

  // Pasting several lines into an add-topic field adds them all at once.
  list.addEventListener('paste', function (event) {
    const input = event.target;
    if (!input.matches || !input.matches('.add-topic input')) return;
    const text = (event.clipboardData || window.clipboardData).getData('text');
    if (!/\r?\n/.test(text.trim())) return;
    const titles = splitLines(text);
    if (titles.length < 2) return;
    event.preventDefault();
    const course = findCourse(input.closest('form').dataset.course);
    if (course) addTopics(course, titles);
  });

  function onCheckbox(event, fromUpNext) {
    const box = event.target;
    if (!box.matches || !box.matches('input.checkbox[data-topic]')) return;
    const course = findCourse(box.dataset.course);
    const topic = findTopic(course, box.dataset.topic);
    if (!topic) return;
    const before = JSON.stringify(courses);
    const justCompleted = toggleTopic(course, topic, box.checked);
    let focus = null;
    if (fromUpNext) {
      const next = course.topics.find(function (t) { return !t.done; });
      focus = next ? 'un-' + next.id : null;
    }
    render(focus ? { focus: focus } : undefined);
    if (fromUpNext && !focus) {
      const any = $('upnext-list').querySelector('.checkbox');
      if (any) any.focus({ preventScroll: true });
    }
    if (fromUpNext && box.checked) {
      // The item leaves the list once ticked, so offer a way back.
      undoSnapshot = before;
      toast(justCompleted ? '“' + course.title + '” is complete. Well done!' : 'Marked “' + topic.title + '” done', { action: 'Undo', onAction: undo });
    } else if (justCompleted) {
      toast('“' + course.title + '” is complete. Well done!');
    }
  }

  list.addEventListener('change', function (event) { onCheckbox(event, false); });
  $('upnext-list').addEventListener('change', function (event) { onCheckbox(event, true); });

  list.addEventListener('click', function (event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const course = findCourse(button.dataset.course);
    if (!course) return;
    const action = button.dataset.action;
    if (action === 'toggle-collapse') {
      if (search.value.trim()) { search.value = ''; }
      course.collapsed = !course.collapsed;
      touch();
      render();
    } else if (action === 'course-menu') {
      openMenu(button, courseMenuItems(course));
    } else if (action === 'topic-menu') {
      const topic = findTopic(course, button.dataset.topic);
      if (topic) openMenu(button, topicMenuItems(course, topic));
    }
  });

  list.addEventListener('dblclick', function (event) {
    const text = event.target.closest('.course-title');
    if (!text) return;
    const course = findCourse(text.closest('.course').dataset.course);
    if (course) startCourseRename(course);
  });

  /* --- Toolbar --- */
  search.addEventListener('input', applyFilters);
  search.addEventListener('keydown', function (event) {
    if (event.key === 'Escape' && search.value) { event.preventDefault(); search.value = ''; applyFilters(); }
  });
  $('search-clear').addEventListener('click', function () { search.value = ''; applyFilters(); search.focus(); });

  document.querySelectorAll('.segmented button').forEach(function (button) {
    button.addEventListener('click', function () {
      prefs.filter = button.dataset.filter;
      savePrefs();
      applyView();
      applyFilters();
    });
  });

  $('clear-filters').addEventListener('click', function () {
    search.value = '';
    prefs.filter = 'all';
    savePrefs();
    applyView();
    applyFilters();
    search.focus();
  });

  $('toggle-all').addEventListener('click', function () {
    const collapse = courses.some(function (c) { return !c.collapsed; });
    courses.forEach(function (c) { c.collapsed = collapse; });
    touch();
    render();
    $('toggle-all').focus();
  });

  /* ======================================================================
     Dialogs
     ====================================================================== */
  function openDialog(dialog) {
    closeMenu(false);
    dialog._returnFocus = document.activeElement;
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  }

  function closeDialog(dialog) {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  }

  [newDialog, accountDialog, confirmDialog].forEach(function (dialog) {
    dialog.addEventListener('close', function () {
      const target = dialog._returnFocus;
      dialog._returnFocus = null;
      if (target && document.contains(target) && !target.closest('[hidden]')) target.focus();
    });
    // Click on the backdrop closes the dialog.
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) closeDialog(dialog);
      if (event.target.closest('[data-close]')) closeDialog(dialog);
    });
  });

  /* --- Confirm --- */
  function confirmAction(opts) {
    return new Promise(function (resolve) {
      $('confirm-title').textContent = opts.title;
      $('confirm-copy').textContent = opts.message;
      const ok = $('confirm-ok');
      ok.textContent = opts.confirm || 'Confirm';
      ok.className = 'btn ' + (opts.danger ? 'btn-danger' : 'btn-primary');
      confirmDialog.returnValue = 'cancel';
      confirmDialog.addEventListener('close', function handler() {
        confirmDialog.removeEventListener('close', handler);
        resolve(confirmDialog.returnValue === 'ok');
      });
      openDialog(confirmDialog);
      $('confirm-cancel').focus();
    });
  }

  /* --- New course --- */
  const newName = $('new-course-name');
  const newTopics = $('new-course-topics');
  const newError = $('new-course-error');

  function showNewCourse() {
    if (appShell.hidden) return;
    $('new-course-form').reset();
    setFieldError(newName, newError, '');
    openDialog(newDialog);
    newName.focus();
  }

  newName.addEventListener('input', function () { if (newName.value.trim()) setFieldError(newName, newError, ''); });

  $('new-course-form').addEventListener('submit', function (event) {
    event.preventDefault();
    const title = newName.value.trim().slice(0, 100);
    if (!title) { setFieldError(newName, newError, 'Give your course a name.'); newName.focus(); return; }
    const topics = splitLines(newTopics.value).map(function (t) { return { id: uid(), title: t, done: false }; });
    const course = { id: uid(), title: title, collapsed: false, topics: topics };
    courses.push(course);
    newDialog._returnFocus = null;
    closeDialog(newDialog);
    if (search.value || prefs.filter !== 'all') { search.value = ''; prefs.filter = 'all'; savePrefs(); applyView(); }
    touch();
    render({ focus: topics.length ? 'tg-' + course.id : 'add-' + course.id, animate: true });
    const card = cardFor(course.id);
    if (card) card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    toast('Created “' + title + '”' + (topics.length ? ' with ' + plural(topics.length, 'topic') : ''));
  });

  $('new-course-btn').addEventListener('click', showNewCourse);
  $('empty-new').addEventListener('click', showNewCourse);

  /* --- Account & reminders --- */
  const settingsFieldset = $('settings-fieldset');
  const settingsSave = $('settings-save');
  const settingsAlert = $('settings-alert');
  const reminderEnabled = $('reminder-enabled');
  const reminderFields = ['reminder-email', 'reminder-subject', 'reminder-time', 'reminder-timezone', 'detect-timezone'].map($);
  let timezonesLoaded = false;

  function deviceTimezone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }

  function loadTimezones() {
    if (timezonesLoaded) return;
    timezonesLoaded = true;
    try {
      if (typeof Intl.supportedValuesOf === 'function') {
        $('timezone-list').innerHTML = Intl.supportedValuesOf('timeZone').map(function (tz) { return '<option value="' + esc(tz) + '">'; }).join('');
      }
    } catch (e) {}
  }

  function syncReminderFields() {
    const off = !reminderEnabled.checked;
    reminderFields.forEach(function (el) { el.disabled = off || settingsFieldset.disabled; });
    $('reminder-fields').style.opacity = off ? '.55' : '';
  }

  function showSettingsError(message) {
    settingsAlert.innerHTML = message ? icon('alert') + '<span>' + esc(message) + '</span>' : '';
    settingsAlert.hidden = !message;
  }

  async function loadSettings() {
    settingsFieldset.disabled = true;
    settingsSave.disabled = true;
    settingsSave.innerHTML = '<span class="spinner" aria-hidden="true"></span>Loading…';
    showSettingsError('');
    try {
      const response = await fetch('/api/settings', { cache: 'no-store' });
      if (response.status === 401) { showGate({ message: 'Your session expired. Request a new sign-in link.', kind: 'error' }); return; }
      if (!response.ok) throw new Error('load failed');
      const s = await response.json();
      reminderEnabled.checked = Boolean(s.reminderEnabled);
      $('reminder-email').value = s.reminderEmail || sessionEmail;
      $('reminder-subject').value = s.reminderSubject || '';
      $('reminder-time').value = s.reminderTime || '12:35';
      $('reminder-timezone').value = s.timezone || deviceTimezone();
      settingsFieldset.disabled = false;
      settingsSave.disabled = false;
    } catch (e) {
      showSettingsError('We couldn’t load your reminder settings. Close this window and try again.');
    } finally {
      settingsSave.textContent = 'Save changes';
      syncReminderFields();
    }
  }

  function openAccount() {
    if (!sessionEmail) { showGate(); return; }
    $('account-email-label').textContent = sessionEmail;
    const tz = deviceTimezone();
    $('detected-timezone').textContent = tz ? '(' + tz + ')' : '';
    loadTimezones();
    openDialog(accountDialog);
    accountDialog.querySelector('[data-close]').focus();
    loadSettings();
  }

  reminderEnabled.addEventListener('change', syncReminderFields);
  $('detect-timezone').addEventListener('click', function () {
    const tz = deviceTimezone();
    if (tz) $('reminder-timezone').value = tz;
  });

  $('settings-form').addEventListener('submit', async function (event) {
    event.preventDefault();
    showSettingsError('');
    const email = $('reminder-email').value.trim();
    const subject = $('reminder-subject').value.trim();
    const time = $('reminder-time').value;
    const timezone = $('reminder-timezone').value.trim();
    if (reminderEnabled.checked) {
      if (!validEmail(email)) { showSettingsError('Enter a valid email address for reminders.'); $('reminder-email').focus(); return; }
      if (!subject) { showSettingsError('The subject line can’t be empty.'); $('reminder-subject').focus(); return; }
      if (!time) { showSettingsError('Choose a time for your reminder.'); $('reminder-time').focus(); return; }
      if (!timezone) { showSettingsError('Choose a timezone.'); $('reminder-timezone').focus(); return; }
    }
    settingsSave.disabled = true;
    settingsSave.innerHTML = '<span class="spinner" aria-hidden="true"></span>Saving…';
    try {
      const response = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ reminderEnabled: reminderEnabled.checked, reminderEmail: email, reminderSubject: subject, reminderTime: time, timezone: timezone })
      });
      const data = await response.json().catch(function () { return {}; });
      if (!response.ok) throw new Error(data.error || 'Couldn’t save your settings. Try again.');
      closeDialog(accountDialog);
      toast(reminderEnabled.checked ? 'Reminder set for ' + time + ' daily' : 'Daily reminder turned off');
    } catch (e) {
      showSettingsError(e.message || 'Couldn’t save your settings. Try again.');
    } finally {
      settingsSave.disabled = false;
      settingsSave.textContent = 'Save changes';
    }
  });

  async function signOut() {
    try { await fetch('/api/auth/logout', { method: 'POST' }); } catch (e) {}
    if (accountDialog.open) { accountDialog._returnFocus = null; closeDialog(accountDialog); }
    setSync('offline');
    showGate({ message: 'You’ve been signed out.', kind: 'ok' });
  }

  $('signout-btn').addEventListener('click', signOut);
  $('menu-btn').addEventListener('click', function () { openMenu(this, accountMenuItems()); });

  /* ======================================================================
     Import / export / install
     ====================================================================== */
  function exportData() {
    const payload = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), courses: courses }, null, 2);
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'syllabus-backup-' + new Date().toISOString().slice(0, 10) + '.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    toast('Backup downloaded');
  }

  importFile.addEventListener('change', function () {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async function () {
      importFile.value = '';
      let incoming;
      try {
        const parsed = JSON.parse(String(reader.result));
        if (!Array.isArray(parsed) && !(parsed && Array.isArray(parsed.courses))) throw new Error('shape');
        incoming = normalize(parsed);
      } catch (e) {
        toast('That file isn’t a Syllabus backup');
        return;
      }
      const topicCount = incoming.reduce(function (s, c) { return s + c.topics.length; }, 0);
      const ok = await confirmAction({
        title: 'Replace your courses?',
        message: 'This replaces your ' + plural(courses.length, 'current course') + ' with ' + plural(incoming.length, 'course') + ' and ' + plural(topicCount, 'topic') + ' from “' + file.name + '”. You can undo this right after.',
        confirm: 'Replace courses',
        danger: true
      });
      if (!ok) return;
      undoable('Imported ' + plural(incoming.length, 'course'), function () { courses = incoming; });
    };
    reader.onerror = function () { toast('Couldn’t read that file'); importFile.value = ''; };
    reader.readAsText(file);
  });

  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }

  async function installApp() {
    if (installPrompt) {
      installPrompt.prompt();
      await installPrompt.userChoice;
      installPrompt = null;
    } else {
      toast('Use your browser menu → Install app. On iPhone: Share → Add to Home Screen.');
    }
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault();
    installPrompt = event;
  });
  window.addEventListener('appinstalled', function () { installPrompt = null; toast('Syllabus installed'); });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    window.addEventListener('load', function () { navigator.serviceWorker.register('/sw.js').catch(function () {}); });
  }

  /* ======================================================================
     Keyboard shortcuts
     ====================================================================== */
  document.addEventListener('keydown', function (event) {
    if (appShell.hidden) return;
    if (document.querySelector('dialog[open]') || menuTrigger) return;
    const t = event.target;
    const typing = t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable;

    if ((event.ctrlKey || event.metaKey) && !event.shiftKey && event.key.toLowerCase() === 'z' && !typing && undoSnapshot) {
      event.preventDefault();
      undo();
      return;
    }
    if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === '/') { event.preventDefault(); search.focus(); search.select(); }
    else if (event.key === 'n' || event.key === 'N') { event.preventDefault(); showNewCourse(); }
  });

  /* ======================================================================
     Boot
     ====================================================================== */
  const authResult = new URLSearchParams(location.search).get('auth');
  authNotice = authResult || '';
  if (authResult) history.replaceState({}, '', location.pathname);

  applyView();
  render();
  initAuth();
})();
