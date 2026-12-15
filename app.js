/* ==========================================================================
   UniSeat — App (Firebase Auth + Firestore)
   Needs: firebase-config.js (window.FIREBASE_CONFIG) and Firebase compat SDK.
   ========================================================================== */

(() => {
  'use strict';

  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // QR pattern from Figma (9x9 grid)
  const QR_CELLS = [
    [0, 0], [1, 0], [2, 0], [3, 0], [6, 0], [7, 0], [8, 0],
    [0, 1], [1, 1], [2, 1], [4, 1], [6, 1], [7, 1], [8, 1],
    [0, 2], [1, 2], [2, 2], [6, 2], [7, 2], [8, 2],
    [0, 3], [3, 3], [6, 3],
    [1, 4], [4, 4], [7, 4],
    [0, 6], [1, 6], [2, 6], [3, 6], [6, 6],
    [0, 7], [1, 7], [2, 7], [4, 7], [7, 7],
    [0, 8], [1, 8], [2, 8]
  ];

  // Demo seats that are always taken (on top of live bookings)
  const BOOKED_SEATS = new Set(['A6', 'A7', 'B2', 'B3', 'B10', 'C6', 'C10', 'D11']);

  const FACILITY = {
    classroom: ['Classroom', 'classroom-detail'],
    lab: ['Laboratory', 'lab-detail'],
    auditorium: ['Auditorium', 'auditorium-detail'],
    lkc: ['Library', 'lkc-detail'],
    meeting: ['Library', 'lkc-detail'],
    discussion: ['Library', 'lkc-detail']
  };
  const isRoomKind = (k) => k === 'meeting' || k === 'discussion';
  const seatText = (b) => (isRoomKind(b.kind) ? 'Whole room (6 seats)' : `Seat ${b.seat}`);

  const ALLOWED_DOMAIN = '@binus.ac.id';

  const state = {
    kind: 'classroom',
    currentScreen: 'login',
    history: [],

    // Reservation flow draft
    calYear: new Date().getFullYear(),
    calMonth: new Date().getMonth(),
    selectedRoom: 'Classroom C0301',
    selectedDateObj: null,
    selectedTime: null,
    selectedSeat: null,
    bookingNote: '',
    liveSlots: [],       // slots already taken for chosen date+time (from Firestore)
    saving: false,

    // Bookings UI
    selectedBookingId: null,
    lastBookingId: null,
    cancelId: null,
    myBookingTab: 'upcoming',

    // Prefs
    bookingUpdates: 'On',
    reservationReminders: 'On'
  };

  // ==================== DOM ====================
  const $ = (id) => document.getElementById(id);
  const appEl = $('app');
  const footerEl = $('app-footer');
  const footerItems = { home: $('footer-home'), 'my-booking': $('footer-booking'), profile: $('footer-profile') };
  const footerIcons = { home: $('footer-icon-home'), 'my-booking': $('footer-icon-booking'), profile: $('footer-icon-profile') };

  const modalBackdrop = $('modal-backdrop');
  const dialogCancelConfirm = $('dialog-cancel-confirm');
  const dialogCancelSuccess = $('dialog-cancel-success');
  const dialogLogoutConfirm = $('dialog-logout-confirm');
  const toastEl = $('proto-toast');
  let toastTimer = null;

  // ==================== HELPERS ====================
  const pad2 = (n) => String(n).padStart(2, '0');
  const formatDateLong = (d) => `${WEEKDAYS[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  const formatDateShort = (d) => `${WEEKDAYS_SHORT[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  const formatDateCompact = (d) => `${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  const isoDate = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const parseIso = (s) => {
    const [y, m, d] = s.split('-').map(Number);
    return new Date(y, m - 1, d);
  };
  const startOfToday = () => {
    const t = new Date();
    return new Date(t.getFullYear(), t.getMonth(), t.getDate());
  };
  const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  const selDate = () => state.selectedDateObj || startOfToday();

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add('hidden'), 2600);
  }

  function renderQR(target, cellSize) {
    const el = typeof target === 'string' ? $(target) : target;
    if (!el) return;
    el.innerHTML = '';
    const frag = document.createDocumentFragment();
    for (const [col, row] of QR_CELLS) {
      const cell = document.createElement('div');
      cell.className = 'qr-cell';
      cell.style.left = `${col * cellSize - 1}px`;
      cell.style.top = `${row * cellSize - 1}px`;
      frag.appendChild(cell);
    }
    el.appendChild(frag);
  }

  // ==================== FIREBASE ====================
  const cfg = window.FIREBASE_CONFIG;
  const configured = Boolean(cfg && cfg.apiKey && !/YOUR_/.test(cfg.apiKey));
  let auth = null;
  let db = null;
  let user = null;
  let unsubBookings = null;
  let bookings = []; // raw docs of current user

  const isBinus = (email) => (email || '').toLowerCase().endsWith(ALLOWED_DOMAIN);
  const userEmail = (u) => u.email || ((u.providerData || []).find((p) => p && p.email) || {}).email || '';

  function slotKey(room, date, time, seat) {
    return [room, date, time, seat].join('|').replace(/\//g, '_');
  }

  // ---- Auth UI ----
  function setLoginUI({ status = '', error = '' } = {}) {
    $('login-status').textContent = status;
    $('login-error').textContent = error;
  }

  function setAuthMode(mode) {
    ['login', 'register', 'verify'].forEach((m) => $(`auth-${m}`).classList.toggle('hidden', m !== mode));
    $('screen-login').dataset.mode = mode;
    setLoginUI();
    $('screen-login').scrollTop = 0;
  }

  const setBusy = (btn, busy, label) => {
    btn.disabled = busy;
    if (label) btn.textContent = busy ? 'Please wait…' : label;
  };

  function authError(err) {
    switch (err && err.code) {
      case 'auth/invalid-credential':
      case 'auth/user-not-found':
      case 'auth/wrong-password':
      case 'auth/invalid-login-credentials':
        return 'Wrong email or password.';
      case 'auth/email-already-in-use':
        return 'An account with this email already exists. Log in instead.';
      case 'auth/weak-password':
        return 'Password is too weak. Use at least 8 characters.';
      case 'auth/invalid-email':
        return 'Email address is not valid.';
      case 'auth/too-many-requests':
        return 'Too many tries. Wait a moment and try again.';
      case 'auth/network-request-failed':
        return 'No internet connection.';
      case 'auth/operation-not-allowed':
        return 'Email/password sign-in is not enabled in Firebase yet.';
      default:
        return `Something went wrong (${(err && (err.code || err.message)) || 'unknown'}).`;
    }
  }

  function initFirebase() {
    if (!configured || !window.firebase) {
      setLoginUI({ error: 'Firebase is not set up yet. Fill in firebase-config.js, then reload.' });
      $('auth-login').querySelectorAll('input,button').forEach((el) => (el.disabled = true));
      return;
    }
    firebase.initializeApp(cfg);
    auth = firebase.auth();
    db = firebase.firestore();
    auth.onAuthStateChanged(handleAuth);
  }

  async function handleAuth(u) {
    if (u && !isBinus(userEmail(u))) {
      await auth.signOut();
      return;
    }
    if (!u) {
      onSignedOut();
    } else if (!u.emailVerified) {
      showVerify(u); // logged in but email not confirmed yet
    } else {
      onSignedIn(u);
    }
  }

  function showVerify(u) {
    user = null;
    $('verify-email').textContent = userEmail(u);
    setAuthMode('verify');
    navigateTo('login', { pushHistory: false, force: true });
  }

  function validEmail(v) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  }

  async function doLogin(e) {
    e.preventDefault();
    const email = $('login-email').value.trim().toLowerCase();
    const pw = $('login-password').value;
    if (!validEmail(email) || !isBinus(email)) return setLoginUI({ error: `Use your ${ALLOWED_DOMAIN} email.` });
    if (!pw) return setLoginUI({ error: 'Enter your password.' });
    setLoginUI({ status: 'Logging in…' });
    setBusy($('btn-login'), true);
    try {
      await auth.signInWithEmailAndPassword(email, pw);
      $('login-password').value = '';
      setLoginUI();
    } catch (err) {
      setLoginUI({ error: authError(err) });
    } finally {
      setBusy($('btn-login'), false);
    }
  }

  async function doRegister(e) {
    e.preventDefault();
    const name = $('reg-name').value.trim().replace(/\s+/g, ' ');
    const dob = $('reg-dob').value; // yyyy-mm-dd
    const email = $('reg-email').value.trim().toLowerCase();
    const pw = $('reg-password').value;
    const pw2 = $('reg-password2').value;

    if (name.length < 2) return setLoginUI({ error: 'Enter your full name.' });
    if (!dob || parseIso(dob) >= startOfToday() || parseIso(dob).getFullYear() < 1920) {
      return setLoginUI({ error: 'Enter a valid date of birth.' });
    }
    if (!validEmail(email)) return setLoginUI({ error: 'Email address is not valid.' });
    if (!isBinus(email)) return setLoginUI({ error: `Email must end with ${ALLOWED_DOMAIN}.` });
    if (pw.length < 8) return setLoginUI({ error: 'Password needs at least 8 characters.' });
    if (pw !== pw2) return setLoginUI({ error: 'Passwords do not match.' });

    setLoginUI({ status: 'Creating account…' });
    setBusy($('btn-register'), true);
    try {
      const cred = await auth.createUserWithEmailAndPassword(email, pw);
      const u = cred.user;
      await u.updateProfile({ displayName: name }).catch(() => {});
      await db.collection('users').doc(u.uid).set({ name, email, dob }, { merge: true }).catch(() => {});
      await u.sendEmailVerification().catch(() => {});
      ['reg-password', 'reg-password2'].forEach((id) => ($(id).value = ''));
      showVerify(u);
      setLoginUI({ status: 'Account created. We sent you a verification email.' });
    } catch (err) {
      setLoginUI({ error: authError(err) });
    } finally {
      setBusy($('btn-register'), false);
    }
  }

  async function doVerifiedCheck() {
    const u = auth.currentUser;
    if (!u) return setAuthMode('login');
    setLoginUI({ status: 'Checking…' });
    try {
      await u.reload();
      if (u.emailVerified) {
        await u.getIdToken(true); // refresh so Firestore rules see email_verified
        setLoginUI();
        onSignedIn(u);
      } else {
        setLoginUI({ error: 'Email is not verified yet. Open the link in your inbox first.' });
      }
    } catch (err) {
      setLoginUI({ error: authError(err) });
    }
  }

  async function doResend() {
    const u = auth.currentUser;
    if (!u) return;
    try {
      await u.sendEmailVerification();
      setLoginUI({ status: 'Verification email sent again. Check inbox and spam.' });
    } catch (err) {
      setLoginUI({ error: authError(err) });
    }
  }

  async function doForgot() {
    const email = $('login-email').value.trim().toLowerCase();
    if (!validEmail(email) || !isBinus(email)) return setLoginUI({ error: `Type your ${ALLOWED_DOMAIN} email above first.` });
    try {
      await auth.sendPasswordResetEmail(email);
    } catch (err) {
      if (err.code !== 'auth/user-not-found') return setLoginUI({ error: authError(err) });
    }
    setLoginUI({ status: 'If this account exists, a reset link was sent to your email.' });
  }

  function fillUser(name, email, dob) {
    const first = (name || email.split('@')[0]).trim().split(/\s+/)[0];
    document.querySelectorAll('.js-name').forEach((el) => (el.textContent = name || first));
    document.querySelectorAll('.js-email').forEach((el) => (el.textContent = email));
    document.querySelectorAll('.js-dob').forEach((el) => (el.textContent = dob ? formatDateLong(parseIso(dob)) : '—'));
    $('home-greeting').textContent = `Hi, ${first}!`;
  }

  function onSignedIn(u) {
    user = u;
    const email = userEmail(u);
    fillUser(u.displayName, email, '');

    // Profile record + prefs
    const userRef = db.collection('users').doc(u.uid);
    userRef.get().then((snap) => {
      const data = snap.exists ? snap.data() : {};
      fillUser(data.name || u.displayName, email, data.dob || '');
      const p = data.prefs || {};
      if (p.bookingUpdates) state.bookingUpdates = p.bookingUpdates;
      if (p.reservationReminders) state.reservationReminders = p.reservationReminders;
      syncSettings();
    }).catch(() => {});

    // Live bookings of this account
    if (unsubBookings) unsubBookings();
    unsubBookings = db.collection('bookings').where('uid', '==', u.uid).onSnapshot(
      (snap) => {
        bookings = snap.docs.map((d) => d.data());
        renderBookings();
      },
      () => showToast('Could not load bookings.')
    );

    state.history = [];
    resetBookingDraft();
    state.myBookingTab = 'upcoming';
    navigateTo('home', { pushHistory: false });
  }

  function onSignedOut() {
    if (unsubBookings) unsubBookings();
    unsubBookings = null;
    user = null;
    bookings = [];
    state.history = [];
    closeOverlays();
    renderBookings();
    setAuthMode('login');
    navigateTo('login', { pushHistory: false });
  }

  // ==================== BOOKING VIEW MODEL ====================
  function toView(b) {
    const d = parseIso(b.date);
    const [s, e] = b.time.split(/\s*-\s*/);
    const startAt = new Date(d);
    startAt.setHours(...s.split(':').map(Number), 0, 0);
    const endAt = new Date(d);
    endAt.setHours(...e.split(':').map(Number), 0, 0);
    const status = b.status === 'cancelled' ? 'cancelled' : endAt < new Date() ? 'completed' : 'upcoming';
    return {
      ...b,
      dateObj: d,
      dateShort: formatDateShort(d),
      dateCompact: formatDateCompact(d),
      timeCompact: `${s}-${e}`,
      timeEnDash: `${s} – ${e}`,
      start: s,
      startAt,
      status
    };
  }

  const findView = (id) => {
    const raw = bookings.find((b) => b.id === id);
    return raw ? toView(raw) : null;
  };

  function groups() {
    const views = bookings.map(toView);
    return {
      up: views.filter((v) => v.status === 'upcoming').sort((a, b) => a.startAt - b.startAt),
      done: views.filter((v) => v.status === 'completed').sort((a, b) => b.startAt - a.startAt),
      can: views.filter((v) => v.status === 'cancelled').sort((a, b) => b.startAt - a.startAt)
    };
  }

  function cardHTML(v) {
    const up = v.status === 'upcoming';
    const badge = v.status === 'cancelled'
      ? '<div class="cancelled-badge">Cancelled</div>'
      : '<div class="completed-badge">Completed</div>';
    return `<div class="${up ? 'my-booking-card' : 'my-booking-cancelled-card'}">
      <div class="my-booking-info">
        <div class="mb-room">${v.room}</div>
        <div class="mb-campus">BINUS Alam Sutera</div>
        <div class="mb-row">▦ ${v.dateShort}</div>
        <div class="mb-row">◷ ${v.timeEnDash}</div>
        <div class="mb-seat">▭ ${seatText(v)}</div>
      </div>
      ${up ? '<div class="qr-code-90" data-qr aria-label="Booking QR Code"></div>' : badge}
      <div class="mb-booking-id">Booking ID: ${v.id}</div>
      ${up ? `<div class="mb-actions">
        <button type="button" class="btn-mb-details" data-act="details" data-id="${v.id}">View Details</button>
        <button type="button" class="btn-mb-cancel" data-act="cancel" data-id="${v.id}">Cancel Booking</button>
      </div>` : ''}
    </div>`;
  }

  function fillList(el, list, emptyText) {
    el.innerHTML = list.length ? list.map(cardHTML).join('') : `<div class="empty-state-card"><p>${emptyText}</p></div>`;
    el.querySelectorAll('[data-qr]').forEach((q) => renderQR(q, 10));
  }

  function renderBookings() {
    const g = groups();
    $('tab-upcoming').textContent = `Upcoming (${g.up.length})`;
    $('tab-completed').textContent = `Completed (${g.done.length})`;
    $('tab-cancelled').textContent = `Cancelled (${g.can.length})`;
    fillList($('list-upcoming'), g.up, 'No upcoming bookings.');
    fillList($('list-completed'), g.done, 'No completed bookings yet.');
    fillList($('list-cancelled'), g.can, 'No cancelled bookings yet.');
    renderHome(g.up);
    renderHistory(g);
    if (state.currentScreen === 'booking-details') syncBookingDetails();
  }

  function renderHome(up) {
    const list = $('home-upcoming-list');
    if (!up.length) {
      list.innerHTML = '<p class="home-empty">No upcoming reservations yet.<br />Pick a facility above to book a seat.</p>';
      return;
    }
    const today = startOfToday();
    list.innerHTML = up.map((v) => `
      <button type="button" class="upcoming-reserv-card" data-id="${v.id}">
        <div class="upcoming-clock-icon">
          <div class="clock-outer"><img src="assets/schedule-clock.svg" alt="" /></div>
          <div class="clock-hand"><img src="assets/schedule-hand.svg" alt="" /></div>
        </div>
        <div class="upcoming-reserv-text">
          <div class="upcoming-reserv-name">${FACILITY[v.kind][0]}</div>
          <div class="upcoming-reserv-time">${sameDay(v.dateObj, today) ? 'Today' : v.dateShort}, ${v.timeCompact}</div>
          <div class="upcoming-reserv-seat">${seatText(v)}</div>
        </div>
        <div class="upcoming-next-icon"><img src="assets/next-arrow.svg" alt="" /></div>
      </button>`).join('');
  }

  function renderHistory(g) {
    const line = (v) => `<div class="history-cancelled-record">
      <p>${v.room} · ${seatText(v)}</p><p>${v.dateShort} · ${v.timeEnDash}</p><p>Booking ID: ${v.id}</p></div>`;
    $('hist-completed').innerHTML = g.done.length ? g.done.map(line).join('') : '<p class="section-card-desc">No completed bookings yet.</p>';
    $('hist-cancelled').innerHTML = g.can.length ? g.can.map(line).join('') : '<p class="section-card-desc">No cancelled bookings yet.</p>';
  }

  // ==================== NAVIGATION & FOOTER ====================
  function updateFooter(mode) {
    if (mode === 'none') {
      footerEl.classList.add('hidden');
      return;
    }
    footerEl.classList.remove('hidden');
    footerItems.home.classList.toggle('active', mode === 'home');
    footerItems['my-booking'].classList.toggle('active', mode === 'my-booking');
    footerItems.profile.classList.toggle('active', mode === 'profile');
    footerIcons.home.src = mode === 'home' ? 'assets/home-active.svg' : 'assets/home-inactive.svg';
    footerIcons['my-booking'].src = mode === 'my-booking' ? 'assets/booking-active.svg' : 'assets/booking-inactive.svg';
    footerIcons.profile.src = mode === 'profile' ? 'assets/profile-active.svg' : 'assets/profile-inactive.svg';
  }

  function navigateTo(screenId, options = {}) {
    const { pushHistory = true, dissolve = false, force = false } = options;
    if (!user && screenId !== 'login') return; // must sign in first
    if (force && screenId === state.currentScreen) return;
    if (screenId === state.currentScreen) {
      if (screenId === 'my-booking') syncMyBookingView();
      return;
    }

    const prevEl = $(`screen-${state.currentScreen}`);
    const nextEl = $(`screen-${screenId}`);
    if (!nextEl) return;

    if (pushHistory) state.history.push(state.currentScreen);
    if (prevEl) prevEl.classList.remove('active', 'dissolve-enter');

    state.currentScreen = screenId;
    appEl.dataset.activeScreen = screenId;

    if (screenId === 'select-date') renderCalendar();
    if (screenId === 'choose-time') syncChooseTime();
    if (screenId === 'seat-selection') withLive(syncSeatSelection, screenId);
    if (screenId === 'seat-map') withLive(syncSeatMap, screenId);
    if (screenId === 'rooms') withLive(syncRooms, screenId);
    if (screenId === 'summary') syncSummary();
    if (screenId === 'confirmation') syncConfirmation();
    if (screenId === 'my-booking') syncMyBookingView();
    if (screenId === 'booking-details') syncBookingDetails();
    if (screenId === 'settings') syncSettings();

    nextEl.classList.add('active');
    nextEl.scrollTop = 0;
    if (dissolve) {
      nextEl.classList.remove('dissolve-enter');
      void nextEl.offsetWidth;
      nextEl.classList.add('dissolve-enter');
    }

    updateFooter(nextEl.dataset.footer || 'home');
  }

  function goBack() {
    const prev = state.history.pop() || 'home';
    navigateTo(prev, { pushHistory: false });
  }

  // ==================== BOOKING FLOW ====================
  function resetBookingDraft(roomName, kind = 'classroom') {
    state.kind = kind;
    appEl.dataset.kind = kind;
    state.selectedRoom = roomName || 'Classroom C0301';
    const t = new Date();
    state.calYear = t.getFullYear();
    state.calMonth = t.getMonth();
    state.selectedDateObj = null;
    state.selectedTime = null;
    state.selectedSeat = null;
    state.bookingNote = '';
    state.liveSlots = [];
    const noteEl = $('booking-note-input');
    if (noteEl) noteEl.value = '';
  }

  // Load seats already taken for the chosen date + time, then (re)draw the screen
  async function withLive(syncFn, screenId) {
    state.liveSlots = [];
    if (screenId === 'seat-selection') renderSeatGrid();
    syncFn();
    if (!db || !state.selectedTime) return;
    try {
      const snap = await db.collection('slots')
        .where('date', '==', isoDate(selDate()))
        .where('time', '==', state.selectedTime)
        .get();
      state.liveSlots = snap.docs.map((d) => d.data());
    } catch (e) {
      state.liveSlots = [];
    }
    if (state.currentScreen !== screenId) return;
    // drop a selection that just got taken
    if (state.selectedSeat && state.selectedSeat !== 'Room' && liveSeats().has(state.selectedSeat)) state.selectedSeat = null;
    if (state.selectedSeat === 'Room' && liveRooms().has(state.selectedRoom)) state.selectedSeat = null;
    if (screenId === 'seat-selection') renderSeatGrid();
    syncFn();
  }

  const liveSeats = () => new Set(state.liveSlots.filter((s) => s.room === state.selectedRoom && s.seat !== 'Room').map((s) => s.seat));
  const liveRooms = () => new Set(state.liveSlots.filter((s) => s.seat === 'Room').map((s) => s.room));

  // ---- Calendar ----
  function renderCalendar() {
    const grid = $('cal-days-grid');
    const continueBtn = $('btn-date-continue');
    $('cal-month-label').textContent = `${MONTHS[state.calMonth]} ${state.calYear}`;
    grid.innerHTML = '';

    const today = startOfToday();
    const firstDay = new Date(state.calYear, state.calMonth, 1).getDay();
    const daysInMonth = new Date(state.calYear, state.calMonth + 1, 0).getDate();
    const daysInPrevMonth = new Date(state.calYear, state.calMonth, 0).getDate();
    const totalCells = firstDay + daysInMonth > 35 ? 42 : 35;

    for (let i = 0; i < totalCells; i++) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cal-day-btn';

      if (i < firstDay) {
        btn.textContent = String(daysInPrevMonth - firstDay + 1 + i);
        btn.classList.add('other-month');
        btn.disabled = true;
      } else if (i < firstDay + daysInMonth) {
        const day = i - firstDay + 1;
        const date = new Date(state.calYear, state.calMonth, day);
        btn.textContent = String(day);
        if (date < today) {
          btn.classList.add('other-month');
          btn.disabled = true;
        } else {
          if (state.selectedDateObj && sameDay(state.selectedDateObj, date)) btn.classList.add('selected');
          btn.addEventListener('click', () => {
            if (!state.selectedDateObj || !sameDay(state.selectedDateObj, date)) {
              state.selectedTime = null;
              state.selectedSeat = null;
            }
            state.selectedDateObj = date;
            renderCalendar();
          });
        }
      } else {
        btn.textContent = String(i - (firstDay + daysInMonth) + 1);
        btn.classList.add('other-month');
        btn.disabled = true;
      }
      grid.appendChild(btn);
    }

    if (state.selectedDateObj) {
      $('selected-date-display').textContent = formatDateLong(state.selectedDateObj);
      continueBtn.disabled = false;
      continueBtn.classList.remove('disabled');
    } else {
      $('selected-date-display').textContent = '';
      continueBtn.disabled = true;
      continueBtn.classList.add('disabled');
    }
  }

  // ---- Time ----
  function syncChooseTime() {
    const d = selDate();
    $('choose-time-date-title').textContent = formatDateLong(d);
    const now = new Date();
    const slotButtons = document.querySelectorAll('#time-slots-list .time-slot-card.available');
    slotButtons.forEach((btn) => {
      const [h, m] = btn.dataset.time.split(/\s*-\s*/)[0].split(':').map(Number);
      const start = new Date(d);
      start.setHours(h, m, 0, 0);
      const past = start <= now;
      btn.disabled = past;
      btn.classList.toggle('time-past', past);
      if (past && state.selectedTime === btn.dataset.time) state.selectedTime = null;
      btn.classList.toggle('selected', btn.dataset.time === state.selectedTime);
    });
    const hasTime = Boolean(state.selectedTime);
    const continueBtn = $('btn-time-continue');
    continueBtn.disabled = !hasTime;
    continueBtn.classList.toggle('disabled', !hasTime);
  }

  // ---- Classroom seat grid ----
  function renderSeatGrid() {
    const grid = $('seat-grid');
    const taken = liveSeats();
    grid.innerHTML = '';
    for (const r of ['A', 'B', 'C', 'D']) {
      const rowEl = document.createElement('div');
      rowEl.className = 'seat-row';
      const rowLabel = document.createElement('span');
      rowLabel.className = 'seat-row-label';
      rowLabel.textContent = r;
      rowEl.appendChild(rowLabel);

      for (let sec = 0; sec < 3; sec++) {
        const secEl = document.createElement('div');
        secEl.className = 'seat-section';
        for (let offset = 1; offset <= 4; offset++) {
          const seatId = `${r}${sec * 4 + offset}`;
          const tile = document.createElement('button');
          tile.type = 'button';
          tile.className = 'seat-tile';
          tile.dataset.seat = seatId;
          tile.textContent = seatId;
          if (BOOKED_SEATS.has(seatId) || taken.has(seatId)) {
            tile.classList.add('booked');
            tile.disabled = true;
          } else {
            tile.addEventListener('click', () => {
              state.selectedSeat = seatId;
              syncSeatSelection();
            });
          }
          secEl.appendChild(tile);
        }
        rowEl.appendChild(secEl);
      }
      grid.appendChild(rowEl);
    }
  }

  function syncSeatSelection() {
    const timeCompact = (state.selectedTime || '').replace(/\s*-\s*/, '-');
    $('seat-info-room').textContent = state.selectedRoom;
    $('seat-info-date').textContent = `Date: ${formatDateShort(selDate())}`;
    $('seat-info-time').textContent = `Time: ${timeCompact}`;

    document.querySelectorAll('#seat-grid .seat-tile').forEach((tile) => {
      tile.classList.toggle('selected', state.selectedSeat === tile.dataset.seat);
    });

    const btn = $('btn-seat-continue');
    $('selected-seat-value').textContent = state.selectedSeat || '';
    btn.disabled = !state.selectedSeat;
    btn.classList.toggle('disabled', !state.selectedSeat);
  }

  // ---- Lab / Auditorium / LKC seat maps ----
  const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
  const BOOKED_MAP = {
    lab: ['L9', 'R5', 'R12'],
    auditorium: ['B-R51', 'B-M22', 'A-M52', 'A-F11'],
    lkc: ['A6', 'B8', 'D3', 'E9']
  };

  function seatBtn(id, label = id) {
    const off = BOOKED_MAP[state.kind].includes(id) || liveSeats().has(id);
    const cls = off ? 'booked' : state.selectedSeat === id ? 'selected' : '';
    return `<button type="button" class="seat-tile ${cls}" data-seat="${id}" title="${id}" aria-label="Seat ${id}" ${off ? 'disabled' : ''}>${label}</button>`;
  }
  const row = (ids, label) => `<div class="map-row">${ids.map((id) => seatBtn(id, label)).join('')}</div>`;
  const block = (rows, label) => `<div>${rows.map((ids) => row(ids, label)).join('')}</div>`;

  function mapHTML() {
    if (state.kind === 'lab') {
      const side = (p) => block([[1, 6], [7, 6], [13, 5], [18, 5]].map(([s, n]) => range(n).map((i) => `${p}${s + i - 1}`)));
      return `<div class="map-label">FRONT / INSTRUCTOR SCREEN</div>
        <div class="map-blocks">${side('L')}${side('R')}</div>
        <div class="map-center"><span>CENTER</span>${range(4).map((i) => seatBtn(`M${i}`)).join('')}</div>
        <div class="map-label">48 seats total (including 4 central seats)</div>`;
    }
    if (state.kind === 'auditorium') {
      const zone = (name, code, rows, cols) => `<div class="map-label">${name}</div>
        <div class="map-blocks aud ${code === 'R' ? 'rear' : ''}">${['A', 'B', 'C']
          .map((s) => block(range(rows).map((r) => range(cols).map((c) => `${s}-${code}${r}${c}`)), ''))
          .join('')}</div>`;
      return `<div class="whiteboard-bar map-stage">SCREEN / STAGE</div>
        ${zone('REAR', 'R', 6, 2)}${zone('MIDDLE', 'M', 7, 8)}${zone('FRONT', 'F', 4, 7)}
        <div class="map-label">Total capacity: 288 seats</div>`;
    }
    return `<div class="map-label">Individual study seats</div>
      <div class="lkc">${block([...'ABCDEFGH'].map((r) => range(10).map((i) => r + i)))}</div>`;
  }

  function syncSeatMap() {
    $('map-room').textContent = state.selectedRoom;
    $('map-when').textContent = `Date: ${formatDateShort(selDate())} • Time: ${state.selectedTime || ''}`;
    const area = $('map-area');
    const keep = area.scrollTop;
    area.innerHTML = mapHTML();
    area.scrollTop = keep;
    $('map-value').textContent = state.selectedSeat || '';
    const btn = $('btn-map-continue');
    btn.disabled = !state.selectedSeat;
    btn.classList.toggle('disabled', !state.selectedSeat);
  }

  // ---- Meeting / Discussion rooms ----
  function syncRooms() {
    const meeting = state.kind === 'meeting';
    const type = meeting ? 'Meeting Room' : 'Discussion Room';
    const demoBooked = meeting ? [2] : [3, 7];
    const taken = liveRooms();
    $('rooms-title').textContent = `${type} (${meeting ? 2 : 9} Rooms)`;
    $('rooms-info').textContent = `${formatDateShort(selDate())} • ${state.selectedTime || ''}`;
    const seats = (meeting ? ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'] : range(6)).map((s) => `<em>${s}</em>`).join('');
    $('rooms-list').innerHTML = range(meeting ? 2 : 9)
      .map((i) => {
        const name = `${type} ${i}`;
        const off = demoBooked.includes(i) || taken.has(name);
        const sel = state.selectedSeat && state.selectedRoom === name;
        return `<button type="button" class="venue-card room ${sel ? 'selected' : ''}" data-pick="${name}" ${off ? 'disabled' : ''}>
          <b>${name}</b><small>${off ? 'Has already been booked' : 'Available'} · 6 seats</small>
          <span class="mini-seats">${seats}</span></button>`;
      })
      .join('');
    const btn = $('btn-room-continue');
    btn.disabled = !state.selectedSeat;
    btn.classList.toggle('disabled', !state.selectedSeat);
  }

  function bindVenueEvents() {
    document.querySelectorAll('[data-venue]').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetBookingDraft(btn.dataset.venue, btn.dataset.kind);
        navigateTo('select-date');
      });
    });
    $('map-area').addEventListener('click', (e) => {
      const tile = e.target.closest('[data-seat]');
      if (!tile || tile.disabled) return;
      state.selectedSeat = tile.dataset.seat;
      syncSeatMap();
    });
    $('rooms-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-pick]');
      if (!card || card.disabled) return;
      state.selectedRoom = card.dataset.pick;
      state.selectedSeat = 'Room';
      syncRooms();
    });
    ['btn-map-continue', 'btn-room-continue'].forEach((id) => {
      $(id).addEventListener('click', () => {
        if (state.selectedSeat) navigateTo('summary');
      });
    });
    $('btn-reserve-another').addEventListener('click', () => {
      navigateTo(FACILITY[state.kind][1]);
    });
  }

  // ---- Summary / Confirmation ----
  function syncSummary() {
    $('summary-facility').textContent = state.selectedRoom;
    $('summary-date').textContent = formatDateShort(selDate());
    $('summary-time').textContent = (state.selectedTime || '').replace(/\s*-\s*/, '-');
    $('summary-seat').textContent = isRoomKind(state.kind) ? 'Whole room (6 seats)' : state.selectedSeat || '';
  }

  function syncConfirmation() {
    const b = findView(state.lastBookingId);
    if (!b) return;
    $('confirm-booking-id').textContent = b.id;
    $('confirm-room').textContent = b.room;
    $('confirm-date').textContent = b.dateShort;
    $('confirm-time').textContent = b.timeCompact;
    $('confirm-seat').textContent = isRoomKind(b.kind) ? 'Whole room (6 seats)' : b.seat;
  }

  async function confirmBooking() {
    if (state.saving || !user || !db) return;
    const date = isoDate(selDate());
    const { selectedTime: time, selectedRoom: room, selectedSeat: seat, kind } = state;
    if (!time || !seat) return;

    const id = `US-${date.replace(/-/g, '')}-${String(Math.floor(1000 + Math.random() * 9000))}`;
    const slotRef = db.collection('slots').doc(slotKey(room, date, time, isRoomKind(kind) ? 'Room' : seat));
    const bookRef = db.collection('bookings').doc(id);
    const btn = $('btn-confirm-booking');
    state.saving = true;
    btn.disabled = true;
    btn.textContent = 'Saving…';

    try {
      await db.runTransaction(async (tx) => {
        const taken = await tx.get(slotRef);
        if (taken.exists) throw new Error('TAKEN');
        tx.set(slotRef, { uid: user.uid, bookingId: id, room, date, time, seat: isRoomKind(kind) ? 'Room' : seat });
        tx.set(bookRef, {
          id, uid: user.uid, email: userEmail(user), kind, room, date, time,
          seat: isRoomKind(kind) ? 'Room' : seat,
          note: $('booking-note-input').value.trim(),
          status: 'upcoming',
          createdAt: firebase.firestore.FieldValue.serverTimestamp()
        });
      });
      // snapshot listener may arrive a moment later; make sure confirmation has data
      if (!bookings.some((b) => b.id === id)) {
        bookings.push({ id, uid: user.uid, kind, room, date, time, seat: isRoomKind(kind) ? 'Room' : seat, status: 'upcoming' });
        renderBookings();
      }
      state.lastBookingId = id;
      navigateTo('confirmation');
    } catch (err) {
      if (err.message === 'TAKEN' || /permission|already/i.test(err.message || '')) {
        showToast('That seat was just taken. Pick another one.');
        goBack();
      } else {
        showToast('Could not save booking. Try again.');
      }
    } finally {
      state.saving = false;
      btn.disabled = false;
      btn.textContent = 'Confirm Booking';
    }
  }

  // ==================== MY BOOKING / DETAILS ====================
  function setMyBookingTab(tabName) {
    state.myBookingTab = tabName;
    document.querySelectorAll('.booking-tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.tab === tabName));
    ['upcoming', 'completed', 'cancelled'].forEach((t) => $(`panel-${t}`).classList.toggle('active', tabName === t));
  }

  function syncMyBookingView() {
    renderBookings();
    setMyBookingTab(state.myBookingTab);
  }

  function syncBookingDetails() {
    const b = findView(state.selectedBookingId);
    if (!b) return;
    $('bd-id').textContent = b.id;
    $('bd-room').textContent = b.room;
    $('bd-seat').textContent = isRoomKind(b.kind) ? 'Whole room (6 seats)' : b.seat;
    $('bd-facility').textContent = FACILITY[b.kind][0];
    $('bd-date').textContent = b.dateShort;
    $('bd-time').textContent = b.timeCompact;
    $('bd-redeem').textContent = `Redeem before ${b.start}`;
    const pill = $('bd-pill');
    pill.textContent = b.status[0].toUpperCase() + b.status.slice(1);
    pill.className = `upcoming-pill pill-${b.status}`;
    const up = b.status === 'upcoming';
    $('bd-qr-section').classList.toggle('hidden', !up);
    $('btn-bd-cancel').classList.toggle('hidden', !up);
  }

  function syncSettings() {
    $('val-booking-updates').textContent = state.bookingUpdates;
    $('val-reservation-reminders').textContent = state.reservationReminders;
  }

  function savePrefs() {
    if (!db || !user) return;
    db.collection('users').doc(user.uid).set({
      prefs: { bookingUpdates: state.bookingUpdates, reservationReminders: state.reservationReminders }
    }, { merge: true }).catch(() => showToast('Could not save settings.'));
  }

  // ==================== OVERLAYS ====================
  function openOverlay(dialogEl) {
    modalBackdrop.classList.remove('hidden');
    [dialogCancelConfirm, dialogCancelSuccess, dialogLogoutConfirm].forEach((d) => d.classList.add('hidden'));
    dialogEl.classList.remove('hidden');
  }

  function closeOverlays() {
    modalBackdrop.classList.add('hidden');
    [dialogCancelConfirm, dialogCancelSuccess, dialogLogoutConfirm].forEach((d) => d.classList.add('hidden'));
  }

  function openCancelDialog(id) {
    const b = findView(id);
    if (!b) return;
    state.cancelId = id;
    $('dialog-cancel-subtitle').textContent = `${b.room} · ${seatText(b)} · ${b.dateCompact}, ${b.timeCompact}`;
    openOverlay(dialogCancelConfirm);
  }

  async function cancelBooking() {
    const b = findView(state.cancelId);
    if (!b || !db) return;
    const btn = $('btn-yes-cancel');
    btn.disabled = true;
    try {
      const batch = db.batch();
      batch.update(db.collection('bookings').doc(b.id), {
        status: 'cancelled',
        cancelledAt: firebase.firestore.FieldValue.serverTimestamp()
      });
      batch.delete(db.collection('slots').doc(slotKey(b.room, b.date, b.time, b.seat)));
      await batch.commit();
      // reflect instantly, listener will confirm
      const raw = bookings.find((x) => x.id === b.id);
      if (raw) raw.status = 'cancelled';
      renderBookings();
      openOverlay(dialogCancelSuccess);
    } catch (e) {
      closeOverlays();
      showToast('Could not cancel. Try again.');
    } finally {
      btn.disabled = false;
    }
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    $('form-login').addEventListener('submit', doLogin);
    $('form-register').addEventListener('submit', doRegister);
    $('btn-show-register').addEventListener('click', () => setAuthMode('register'));
    $('btn-show-login').addEventListener('click', () => setAuthMode('login'));
    $('btn-forgot').addEventListener('click', doForgot);
    $('btn-verified').addEventListener('click', doVerifiedCheck);
    $('btn-resend').addEventListener('click', doResend);
    $('btn-verify-other').addEventListener('click', () => auth && auth.signOut());

    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.dataset.nav;
        if (target === 'classroom-detail') resetBookingDraft('Classroom C0301');
        if (target === 'my-booking') state.myBookingTab = 'upcoming';
        navigateTo(target);
      });
    });

    document.querySelectorAll('[data-action="back"]').forEach((el) => el.addEventListener('click', goBack));
    $('btn-my-booking-back').addEventListener('click', () => navigateTo('home'));

    document.querySelectorAll('[data-footer-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dest = btn.dataset.footerNav;
        if (dest === 'my-booking') state.myBookingTab = 'upcoming';
        navigateTo(dest);
      });
    });

    // Home: tap upcoming card -> details
    $('home-upcoming-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-id]');
      if (!card) return;
      state.selectedBookingId = card.dataset.id;
      navigateTo('booking-details');
    });

    document.querySelectorAll('.room-select-card.available').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetBookingDraft(btn.dataset.room);
        navigateTo('select-date');
      });
    });

    $('cal-prev-month').addEventListener('click', () => {
      if (state.calMonth === 0) { state.calMonth = 11; state.calYear -= 1; } else state.calMonth -= 1;
      renderCalendar();
    });
    $('cal-next-month').addEventListener('click', () => {
      if (state.calMonth === 11) { state.calMonth = 0; state.calYear += 1; } else state.calMonth += 1;
      renderCalendar();
    });

    $('btn-date-continue').addEventListener('click', () => {
      if (!state.selectedDateObj) return;
      navigateTo('choose-time', { dissolve: true });
    });

    document.querySelectorAll('#time-slots-list .time-slot-card.available').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.disabled) return;
        state.selectedTime = btn.dataset.time;
        state.selectedSeat = null;
        syncChooseTime();
      });
    });

    $('btn-time-continue').addEventListener('click', () => {
      if (!state.selectedTime) return;
      if (state.kind === 'classroom') navigateTo('seat-selection');
      else navigateTo(isRoomKind(state.kind) ? 'rooms' : 'seat-map');
    });

    $('btn-seat-continue').addEventListener('click', () => {
      if (state.selectedSeat) navigateTo('summary');
    });

    $('btn-confirm-booking').addEventListener('click', confirmBooking);

    document.querySelectorAll('.booking-tab').forEach((tab) => {
      tab.addEventListener('click', () => setMyBookingTab(tab.dataset.tab));
    });

    // My Booking card actions (list is re-rendered, so delegate)
    $('list-upcoming').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-act]');
      if (!btn) return;
      if (btn.dataset.act === 'details') {
        state.selectedBookingId = btn.dataset.id;
        navigateTo('booking-details');
      } else {
        openCancelDialog(btn.dataset.id);
      }
    });

    $('btn-bd-cancel').addEventListener('click', () => openCancelDialog(state.selectedBookingId));
    $('btn-keep-booking').addEventListener('click', closeOverlays);
    $('btn-yes-cancel').addEventListener('click', cancelBooking);

    $('btn-cancel-done').addEventListener('click', () => {
      state.myBookingTab = 'cancelled';
      closeOverlays();
      navigateTo('my-booking');
    });

    $('toggle-booking-updates').addEventListener('click', () => {
      state.bookingUpdates = state.bookingUpdates === 'On' ? 'Off' : 'On';
      syncSettings();
      savePrefs();
    });
    $('toggle-reservation-reminders').addEventListener('click', () => {
      state.reservationReminders = state.reservationReminders === 'On' ? 'Off' : 'On';
      syncSettings();
      savePrefs();
    });

    $('btn-profile-logout').addEventListener('click', () => openOverlay(dialogLogoutConfirm));
    $('btn-stay-logged-in').addEventListener('click', closeOverlays);
    $('btn-yes-logout').addEventListener('click', () => {
      closeOverlays();
      if (auth) auth.signOut();
    });

    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) closeOverlays();
    });
  }

  // ==================== MOBILE FULL SCREEN ====================
  const DESIGN_W = 412;
  const MIN_H = 700;
  const rootEl = document.documentElement;

  function isPhone() {
    const small = Math.min(screen.width, screen.height) <= 600;
    const touch = window.matchMedia('(pointer: coarse)').matches;
    return window.innerWidth <= 600 || (touch && small);
  }

  function fitToScreen() {
    if (!isPhone()) {
      rootEl.classList.remove('is-phone');
      ['--scale', '--left'].forEach((p) => appEl.style.removeProperty(p));
      appEl.style.removeProperty('height');
      return;
    }
    const ae = document.activeElement;
    if (ae && (ae.tagName === 'TEXTAREA' || ae.tagName === 'INPUT') && appEl.style.height) return;

    rootEl.classList.add('is-phone');
    const w = rootEl.clientWidth;
    const h = window.innerHeight;
    const scale = Math.min(w / DESIGN_W, h / MIN_H);
    appEl.style.setProperty('--scale', scale);
    appEl.style.setProperty('--left', `${Math.max(0, (w - DESIGN_W * scale) / 2)}px`);
    appEl.style.height = `${h / scale}px`;
  }

  // ==================== INIT ====================
  function init() {
    renderQR('qr-booking-details', 12.222);
    renderSeatGrid();
    renderCalendar();
    renderBookings();
    syncSettings();
    bindEvents();
    bindVenueEvents();
    updateFooter('none');
    fitToScreen();
    window.addEventListener('resize', fitToScreen);
    window.addEventListener('orientationchange', () => setTimeout(fitToScreen, 150));
    document.addEventListener('focusout', () => setTimeout(fitToScreen, 100));
    setAuthMode('login');
    initFirebase();
    // statuses (upcoming -> completed) change with time
    setInterval(() => { if (user) renderBookings(); }, 60000);
  }

  init();
})();
