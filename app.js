/* ==========================================================================
   UniSeat — Interactive Prototype State & Router
   ========================================================================== */

(() => {
  'use strict';

  const MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  const MONTHS_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
  ];

  const WEEKDAYS = [
    'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'
  ];

  const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Exact QR pattern from Figma nodes 111:6272 and 111:6373 (9x9 grid)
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

  const state = {
    kind: 'classroom',
    currentScreen: 'home',
    history: [],

    // Active reservation flow selection
    calYear: 2026,
    calMonth: 11, // December (0-indexed)
    selectedRoom: 'Classroom C0301',
    selectedDateObj: null, // Date instance when picked
    selectedTime: null,    // e.g. '15:00 - 16:00'
    selectedSeat: null,    // e.g. 'C3'
    bookingNote: '',

    // Confirmed / active booking record (initial prototype state)
    activeBooking: {
      id: 'US-20261202-4587',
      kind: 'classroom',
      room: 'Classroom C0301',
      dateShort: 'Wed, 02 Dec 2026',
      dateCompact: '02 Dec 2026',
      timeCompact: '15:00-16:00',
      timeEnDash: '15:00 – 16:00',
      seat: 'C3'
    },

    // Figma prototype variables
    upcomingVisible: true,     // 43:15
    cancelledVisible: false,   // 43:16
    fromMyBooking: false,      // 43:11
    myBookingTab: 'upcoming',
    bookingUpdates: 'On',      // 43:2
    reservationReminders: 'On' // 43:4
  };

  // DOM References
  const appEl = document.getElementById('app');
  const footerEl = document.getElementById('app-footer');
  const footerItems = {
    home: document.getElementById('footer-home'),
    'my-booking': document.getElementById('footer-booking'),
    profile: document.getElementById('footer-profile')
  };
  const footerIcons = {
    home: document.getElementById('footer-icon-home'),
    'my-booking': document.getElementById('footer-icon-booking'),
    profile: document.getElementById('footer-icon-profile')
  };

  const modalBackdrop = document.getElementById('modal-backdrop');
  const dialogCancelConfirm = document.getElementById('dialog-cancel-confirm');
  const dialogCancelSuccess = document.getElementById('dialog-cancel-success');
  const dialogLogoutConfirm = document.getElementById('dialog-logout-confirm');
  const toastEl = document.getElementById('proto-toast');
  let toastTimer = null;

  // ==================== HELPERS ====================
  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function formatDateLong(d) {
    return `${WEEKDAYS[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
  }

  function formatDateShort(d) {
    return `${WEEKDAYS_SHORT[d.getDay()]}, ${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }

  function formatDateCompact(d) {
    return `${pad2(d.getDate())} ${MONTHS_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.classList.add('hidden');
    }, 2000);
  }

  function renderQR(containerId, cellSize) {
    const el = document.getElementById(containerId);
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
    const { pushHistory = true, dissolve = false } = options;
    if (screenId === state.currentScreen) {
      if (screenId === 'my-booking') syncMyBookingView();
      return;
    }

    const prevEl = document.getElementById(`screen-${state.currentScreen}`);
    const nextEl = document.getElementById(`screen-${screenId}`);
    if (!nextEl) return;

    if (pushHistory) {
      state.history.push(state.currentScreen);
    }

    if (prevEl) {
      prevEl.classList.remove('active', 'dissolve-enter');
    }

    state.currentScreen = screenId;
    appEl.dataset.activeScreen = screenId;

    // Screen-specific sync before reveal
    if (screenId === 'select-date') renderCalendar();
    if (screenId === 'choose-time') syncChooseTime();
    if (screenId === 'seat-selection') syncSeatSelection();
    if (screenId === 'seat-map') syncSeatMap();
    if (screenId === 'rooms') syncRooms();
    if (screenId === 'summary') syncSummary();
    if (screenId === 'confirmation') syncConfirmation();
    if (screenId === 'my-booking') syncMyBookingView();
    if (screenId === 'booking-details') syncBookingDetails();
    if (screenId === 'reservation-history') syncReservationHistory();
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

  // ==================== BOOKING FLOW RESET ====================
  function resetBookingDraft(roomName, kind = 'classroom') {
    state.kind = kind;
    appEl.dataset.kind = kind;
    state.selectedRoom = roomName || 'Classroom C0301';
    state.calYear = 2026;
    state.calMonth = 11;
    state.selectedDateObj = null;
    state.selectedTime = null;
    state.selectedSeat = null;
    state.bookingNote = '';
    const noteEl = document.getElementById('booking-note-input');
    if (noteEl) noteEl.value = '';
  }

  // ==================== SCREEN 3: CALENDAR ====================
  function renderCalendar() {
    const monthLabel = document.getElementById('cal-month-label');
    const grid = document.getElementById('cal-days-grid');
    const selectedDisplay = document.getElementById('selected-date-display');
    const continueBtn = document.getElementById('btn-date-continue');

    monthLabel.textContent = `${MONTHS[state.calMonth]} ${state.calYear}`;
    grid.innerHTML = '';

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
        btn.textContent = String(day);
        if (
          state.selectedDateObj &&
          state.selectedDateObj.getFullYear() === state.calYear &&
          state.selectedDateObj.getMonth() === state.calMonth &&
          state.selectedDateObj.getDate() === day
        ) {
          btn.classList.add('selected');
        }
        btn.addEventListener('click', () => {
          state.selectedDateObj = new Date(state.calYear, state.calMonth, day);
          renderCalendar();
        });
      } else {
        btn.textContent = String(i - (firstDay + daysInMonth) + 1);
        btn.classList.add('other-month');
        btn.disabled = true;
      }

      grid.appendChild(btn);
    }

    if (state.selectedDateObj) {
      selectedDisplay.textContent = formatDateLong(state.selectedDateObj);
      continueBtn.disabled = false;
      continueBtn.classList.remove('disabled');
    } else {
      selectedDisplay.textContent = '';
      continueBtn.disabled = true;
      continueBtn.classList.add('disabled');
    }
  }

  // ==================== SCREEN 4: CHOOSE TIME ====================
  function syncChooseTime() {
    const titleEl = document.getElementById('choose-time-date-title');
    const dateObj = state.selectedDateObj || new Date(2026, 11, 2);
    titleEl.textContent = formatDateLong(dateObj);

    const slotButtons = document.querySelectorAll('#time-slots-list .time-slot-card.available');
    slotButtons.forEach((btn) => {
      btn.classList.toggle('selected', btn.dataset.time === state.selectedTime);
    });

    const continueBtn = document.getElementById('btn-time-continue');
    const hasTime = Boolean(state.selectedTime);
    continueBtn.disabled = !hasTime;
    continueBtn.classList.toggle('disabled', !hasTime);
  }

  // ==================== SCREEN 5: SEAT SELECTION ====================
  function renderSeatGrid() {
    const grid = document.getElementById('seat-grid');
    grid.innerHTML = '';
    const rows = ['A', 'B', 'C', 'D'];

    for (const r of rows) {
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
          const num = sec * 4 + offset;
          const seatId = `${r}${num}`;
          const isBooked = BOOKED_SEATS.has(seatId);

          const tile = document.createElement('button');
          tile.type = 'button';
          tile.className = 'seat-tile';
          tile.dataset.seat = seatId;
          tile.textContent = seatId;

          if (isBooked) {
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
    const dateObj = state.selectedDateObj || new Date(2026, 11, 2);
    const timeCompact = (state.selectedTime || '15:00 - 16:00').replace(/\s*-\s*/, '-');

    document.getElementById('seat-info-room').textContent = state.selectedRoom;
    document.getElementById('seat-info-date').textContent = `Date: ${formatDateShort(dateObj)}`;
    document.getElementById('seat-info-time').textContent = `Time: ${timeCompact}`;

    const tiles = document.querySelectorAll('#seat-grid .seat-tile');
    tiles.forEach((tile) => {
      const id = tile.dataset.seat;
      tile.classList.remove('selected', 'c3-initial');
      if (state.selectedSeat === id) {
        tile.classList.add('selected');
      } else if (id === 'C3' && !state.selectedSeat) {
        // Matches Figma 05 Classroom Seat Selection initial state where C3 is highlighted as clickable slot
        tile.classList.add('c3-initial');
      }
    });

    const valEl = document.getElementById('selected-seat-value');
    const continueBtn = document.getElementById('btn-seat-continue');
    if (state.selectedSeat) {
      valEl.textContent = state.selectedSeat;
      continueBtn.disabled = false;
      continueBtn.classList.remove('disabled');
    } else {
      valEl.textContent = '';
      continueBtn.disabled = true;
      continueBtn.classList.add('disabled');
    }
  }

  // ==================== LAB / AUDITORIUM / LKC SEAT MAPS ====================
  const range = (n) => Array.from({ length: n }, (_, i) => i + 1);
  const BOOKED_MAP = {
    lab: ['L9', 'R5', 'R12'],
    auditorium: ['B-R51', 'B-M22', 'A-M52', 'A-F11'],
    lkc: ['A6', 'B8', 'D3', 'E9']
  };

  function seatBtn(id, label = id) {
    const off = BOOKED_MAP[state.kind].includes(id);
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
    const d = state.selectedDateObj || new Date(2026, 11, 2);
    document.getElementById('map-room').textContent = state.selectedRoom;
    document.getElementById('map-when').textContent = `Date: ${formatDateShort(d)} • Time: ${state.selectedTime}`;
    document.getElementById('map-area').innerHTML = mapHTML();
    document.getElementById('map-value').textContent = state.selectedSeat || '';
    const btn = document.getElementById('btn-map-continue');
    btn.disabled = !state.selectedSeat;
    btn.classList.toggle('disabled', !state.selectedSeat);
  }

  // ==================== MEETING / DISCUSSION ROOMS ====================
  function syncRooms() {
    const meeting = state.kind === 'meeting';
    const type = meeting ? 'Meeting Room' : 'Discussion Room';
    const booked = meeting ? [2] : [3, 7];
    document.getElementById('rooms-title').textContent = `${type} (${meeting ? 2 : 9} Rooms)`;
    const d = state.selectedDateObj || new Date(2026, 11, 2);
    document.getElementById('rooms-info').textContent = `${formatDateShort(d)} • ${state.selectedTime}`;
    const seats = (meeting ? ['A1', 'A2', 'A3', 'B1', 'B2', 'B3'] : range(6)).map((s) => `<em>${s}</em>`).join('');
    document.getElementById('rooms-list').innerHTML = range(meeting ? 2 : 9)
      .map((i) => {
        const name = `${type} ${i}`;
        const off = booked.includes(i);
        const sel = state.selectedSeat && state.selectedRoom === name;
        return `<button type="button" class="venue-card room ${sel ? 'selected' : ''}" data-pick="${name}" ${off ? 'disabled' : ''}>
          <b>${name}</b><small>${off ? 'Has already been booked' : 'Available'} · 6 seats</small>
          <span class="mini-seats">${seats}</span></button>`;
      })
      .join('');
    const btn = document.getElementById('btn-room-continue');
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
    document.getElementById('map-area').addEventListener('click', (e) => {
      const tile = e.target.closest('[data-seat]');
      if (!tile) return;
      state.selectedSeat = tile.dataset.seat;
      syncSeatMap();
    });
    document.getElementById('rooms-list').addEventListener('click', (e) => {
      const card = e.target.closest('[data-pick]');
      if (!card) return;
      state.selectedRoom = card.dataset.pick;
      state.selectedSeat = 'Room';
      syncRooms();
    });
    ['btn-map-continue', 'btn-room-continue'].forEach((id) => {
      document.getElementById(id).addEventListener('click', () => {
        if (state.selectedSeat) navigateTo('summary');
      });
    });
    document.getElementById('btn-reserve-another').addEventListener('click', () => {
      navigateTo(FACILITY[state.activeBooking.kind][1]);
    });
  }

  // ==================== SCREEN 6 & 7: SUMMARY & CONFIRMATION ====================
  function syncSummary() {
    const dateObj = state.selectedDateObj || new Date(2026, 11, 2);
    const timeCompact = (state.selectedTime || '15:00 - 16:00').replace(/\s*-\s*/, '-');

    document.getElementById('summary-facility').textContent = state.selectedRoom;
    document.getElementById('summary-date').textContent = formatDateShort(dateObj);
    document.getElementById('summary-time').textContent = timeCompact;
    document.getElementById('summary-seat').textContent = isRoomKind(state.kind) ? 'Whole room (6 seats)' : state.selectedSeat || 'C3';
  }

  function syncConfirmation() {
    const b = state.activeBooking;
    document.getElementById('confirm-booking-id').textContent = b.id;
    document.getElementById('confirm-room').textContent = b.room;
    document.getElementById('confirm-date').textContent = b.dateShort;
    document.getElementById('confirm-time').textContent = b.timeCompact;
    document.getElementById('confirm-seat').textContent = isRoomKind(b.kind) ? 'Whole room (6 seats)' : b.seat;
  }

  // ==================== SCREEN 8 & 9: MY BOOKING & DETAILS ====================
  function setMyBookingTab(tabName) {
    state.myBookingTab = tabName;
    document.querySelectorAll('.booking-tab').forEach((tab) => {
      tab.classList.toggle('active', tab.dataset.tab === tabName);
    });
    document.getElementById('panel-upcoming').classList.toggle('active', tabName === 'upcoming');
    document.getElementById('panel-completed').classList.toggle('active', tabName === 'completed');
    document.getElementById('panel-cancelled').classList.toggle('active', tabName === 'cancelled');
  }

  function syncMyBookingView() {
    const b = state.activeBooking;
    const tabUpcoming = document.getElementById('tab-upcoming');
    tabUpcoming.textContent = state.upcomingVisible ? 'Upcoming (1)' : 'Upcoming (0)';

    // Upcoming card vs empty state
    document.getElementById('upcoming-booking-card').classList.toggle('hidden', !state.upcomingVisible);
    document.getElementById('upcoming-empty-state').classList.toggle('hidden', state.upcomingVisible);

    document.getElementById('mb-upcoming-room').textContent = b.room;
    document.getElementById('mb-upcoming-date').textContent = `▦ ${b.dateShort}`;
    document.getElementById('mb-upcoming-time').textContent = `◷ ${b.timeEnDash}`;
    document.getElementById('mb-upcoming-seat').textContent = `▭ ${seatText(b)}`;
    document.getElementById('mb-upcoming-id').textContent = `Booking ID: ${b.id}`;

    // Cancelled card vs empty state
    document.getElementById('cancelled-booking-card').classList.toggle('hidden', !state.cancelledVisible);
    document.getElementById('cancelled-empty-state').classList.toggle('hidden', state.cancelledVisible);

    document.getElementById('mb-cancelled-room').textContent = b.room;
    document.getElementById('mb-cancelled-date').textContent = `▦ ${b.dateShort}`;
    document.getElementById('mb-cancelled-time').textContent = `◷ ${b.timeEnDash}`;
    document.getElementById('mb-cancelled-seat').textContent = `▭ ${seatText(b)}`;
    document.getElementById('mb-cancelled-id').textContent = `Booking ID: ${b.id}`;

    setMyBookingTab(state.myBookingTab);
    syncHomeCard();
  }

  function syncHomeCard() {
    const b = state.activeBooking;
    const card = document.getElementById('home-upcoming-classroom');
    card.classList.toggle('hidden', !state.upcomingVisible);
    card.querySelector('.upcoming-reserv-name').textContent = FACILITY[b.kind][0];
    card.querySelector('.upcoming-reserv-time').textContent = `${b.dateShort}, ${b.timeCompact}`;
    card.querySelector('.upcoming-reserv-seat').textContent = seatText(b);
  }

  function syncBookingDetails() {
    const b = state.activeBooking;
    document.getElementById('bd-id').textContent = b.id;
    document.getElementById('bd-room').textContent = b.room;
    document.getElementById('bd-seat').textContent = isRoomKind(b.kind) ? 'Whole room (6 seats)' : b.seat;
    document.getElementById('bd-facility').textContent = FACILITY[b.kind][0];
    document.getElementById('bd-date').textContent = b.dateShort;
    document.getElementById('bd-time').textContent = b.timeCompact;
  }

  function syncReservationHistory() {
    const b = state.activeBooking;
    document.getElementById('history-cancelled-empty').classList.toggle('hidden', state.cancelledVisible);
    document.getElementById('history-cancelled-record').classList.toggle('hidden', !state.cancelledVisible);

    document.getElementById('hist-line-1').textContent = `${b.room} · ${seatText(b)}`;
    document.getElementById('hist-line-2').textContent = `${b.dateShort} · ${b.timeEnDash}`;
    document.getElementById('hist-line-3').textContent = `Booking ID: ${b.id}`;
  }

  function syncSettings() {
    document.getElementById('val-booking-updates').textContent = state.bookingUpdates;
    document.getElementById('val-reservation-reminders').textContent = state.reservationReminders;
  }

  // ==================== OVERLAYS ====================
  function openOverlay(dialogEl) {
    modalBackdrop.classList.remove('hidden');
    dialogCancelConfirm.classList.add('hidden');
    dialogCancelSuccess.classList.add('hidden');
    dialogLogoutConfirm.classList.add('hidden');
    dialogEl.classList.remove('hidden');
  }

  function closeOverlays() {
    modalBackdrop.classList.add('hidden');
    dialogCancelConfirm.classList.add('hidden');
    dialogCancelSuccess.classList.add('hidden');
    dialogLogoutConfirm.classList.add('hidden');
  }

  function openCancelDialog(fromMyBooking) {
    state.fromMyBooking = fromMyBooking;
    const b = state.activeBooking;
    document.getElementById('dialog-cancel-subtitle').textContent =
      `${b.room} · ${seatText(b)} · ${b.dateCompact}, ${b.timeCompact}`;
    openOverlay(dialogCancelConfirm);
  }

  // ==================== EVENT WIRING ====================
  function bindEvents() {
    // Generic [data-nav] buttons
    document.querySelectorAll('[data-nav]').forEach((el) => {
      el.addEventListener('click', () => {
        const target = el.dataset.nav;
        if (target === 'classroom-detail') {
          resetBookingDraft('Classroom C0301');
        }
        if (target === 'my-booking') {
          state.myBookingTab = 'upcoming';
        }
        navigateTo(target);
      });
    });

    // Generic back buttons
    document.querySelectorAll('[data-action="back"]').forEach((el) => {
      el.addEventListener('click', goBack);
    });

    // My Booking back button goes directly to Home (per Figma 111:6683 / 111:6714 / 111:6717)
    document.getElementById('btn-my-booking-back').addEventListener('click', () => {
      navigateTo('home');
    });

    // Footer navigation
    document.querySelectorAll('[data-footer-nav]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const dest = btn.dataset.footerNav;
        if (dest === 'my-booking') {
          state.myBookingTab = 'upcoming';
        }
        navigateTo(dest);
      });
    });

    // Home: Library reservation cards
    document.querySelectorAll('[data-upcoming-library]').forEach((btn) => {
      btn.addEventListener('click', () => {
        showToast('Main Library · Today, 13:00 - 15:00 · Seat C3');
      });
    });

    // Classroom Detail: Room selection
    document.querySelectorAll('.room-select-card.available').forEach((btn) => {
      btn.addEventListener('click', () => {
        resetBookingDraft(btn.dataset.room);
        navigateTo('select-date');
      });
    });

    // Calendar month nav
    document.getElementById('cal-prev-month').addEventListener('click', () => {
      if (state.calMonth === 0) {
        state.calMonth = 11;
        state.calYear -= 1;
      } else {
        state.calMonth -= 1;
      }
      renderCalendar();
    });

    document.getElementById('cal-next-month').addEventListener('click', () => {
      if (state.calMonth === 11) {
        state.calMonth = 0;
        state.calYear += 1;
      } else {
        state.calMonth += 1;
      }
      renderCalendar();
    });

    // Select Date Continue (200ms dissolve to Choose Time)
    document.getElementById('btn-date-continue').addEventListener('click', () => {
      if (!state.selectedDateObj) return;
      navigateTo('choose-time', { dissolve: true });
    });

    // Choose Time slot clicks
    document.querySelectorAll('#time-slots-list .time-slot-card.available').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.selectedTime = btn.dataset.time;
        syncChooseTime();
      });
    });

    // Choose Time Continue
    document.getElementById('btn-time-continue').addEventListener('click', () => {
      if (!state.selectedTime) return;
      if (state.kind === 'classroom') navigateTo('seat-selection');
      else navigateTo(isRoomKind(state.kind) ? 'rooms' : 'seat-map');
    });

    // Seat Selection Continue
    document.getElementById('btn-seat-continue').addEventListener('click', () => {
      if (!state.selectedSeat) return;
      navigateTo('summary');
    });

    // Summary Confirm Booking
    document.getElementById('btn-confirm-booking').addEventListener('click', () => {
      const dateObj = state.selectedDateObj || new Date(2026, 11, 2);
      const timeRaw = state.selectedTime || '15:00 - 16:00';
      const y = dateObj.getFullYear();
      const m = pad2(dateObj.getMonth() + 1);
      const d = pad2(dateObj.getDate());
      const isDefaultDec2 = y === 2026 && m === '12' && d === '02';

      state.bookingNote = document.getElementById('booking-note-input').value.trim();
      state.activeBooking = {
        id: isDefaultDec2 ? 'US-20261202-4587' : `US-${y}${m}${d}-4587`,
        kind: state.kind,
        room: state.selectedRoom || 'Classroom C0301',
        dateShort: formatDateShort(dateObj),
        dateCompact: formatDateCompact(dateObj),
        timeCompact: timeRaw.replace(/\s*-\s*/, '-'),
        timeEnDash: timeRaw.replace(/\s*-\s*/, ' – '),
        seat: state.selectedSeat || 'C3'
      };

      // Matches Figma variable updates on Confirm Booking
      state.upcomingVisible = true;
      state.cancelledVisible = false;
      syncHomeCard();
      navigateTo('confirmation');
    });

    // My Booking Tabs
    document.querySelectorAll('.booking-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        setMyBookingTab(tab.dataset.tab);
      });
    });

    // My Booking Card Actions
    document.getElementById('btn-mb-view-details').addEventListener('click', () => {
      navigateTo('booking-details');
    });

    document.getElementById('btn-mb-cancel').addEventListener('click', () => {
      openCancelDialog(true);
    });

    // Booking Details Cancel Action
    document.getElementById('btn-bd-cancel').addEventListener('click', () => {
      openCancelDialog(false);
    });

    // Cancel Confirmation Dialog Buttons (matches Figma conditional 111:6688 & swap 111:6689)
    document.getElementById('btn-keep-booking').addEventListener('click', () => {
      closeOverlays();
      if (state.fromMyBooking) {
        navigateTo('booking-details');
      }
    });

    document.getElementById('btn-yes-cancel').addEventListener('click', () => {
      openOverlay(dialogCancelSuccess);
    });

    // Cancellation Success Done (matches Figma 111:6720)
    document.getElementById('btn-cancel-done').addEventListener('click', () => {
      state.upcomingVisible = false;
      state.cancelledVisible = true;
      state.myBookingTab = 'cancelled';
      closeOverlays();
      navigateTo('my-booking');
    });

    // Settings Toggles (matches Figma 111:6706 & 111:6707)
    document.getElementById('toggle-booking-updates').addEventListener('click', () => {
      state.bookingUpdates = state.bookingUpdates === 'On' ? 'Off' : 'On';
      syncSettings();
    });

    document.getElementById('toggle-reservation-reminders').addEventListener('click', () => {
      state.reservationReminders = state.reservationReminders === 'On' ? 'Off' : 'On';
      syncSettings();
    });

    // Profile Log Out -> Dialog -> Signed Out -> Sign Back In
    document.getElementById('btn-profile-logout').addEventListener('click', () => {
      openOverlay(dialogLogoutConfirm);
    });

    document.getElementById('btn-stay-logged-in').addEventListener('click', closeOverlays);

    document.getElementById('btn-yes-logout').addEventListener('click', () => {
      closeOverlays();
      navigateTo('signed-out');
    });

    document.getElementById('btn-sign-back-in').addEventListener('click', () => {
      navigateTo('profile');
    });

    // Close overlay if backdrop clicked
    modalBackdrop.addEventListener('click', (e) => {
      if (e.target === modalBackdrop) {
        closeOverlays();
      }
    });
  }

  // ==================== MOBILE FULL SCREEN ====================
  const DESIGN_W = 412;
  const MIN_H = 700; // virtual height floor (landscape / tiny phones)
  const rootEl = document.documentElement;

  // Touch device with a small screen = phone. Also any narrow window.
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
    // Keyboard open: keep layout, do not shrink app
    const ae = document.activeElement;
    if (ae && ae.tagName === 'TEXTAREA' && appEl.style.height) return;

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
    renderQR('qr-my-booking', 10);
    renderQR('qr-booking-details', 12.222);
    renderSeatGrid();
    renderCalendar();
    syncMyBookingView();
    syncSettings();
    bindEvents();
    bindVenueEvents();
    updateFooter('home');
    fitToScreen();
    window.addEventListener('resize', fitToScreen);
    window.addEventListener('orientationchange', () => setTimeout(fitToScreen, 150));
    document.addEventListener('focusout', () => setTimeout(fitToScreen, 100));
  }

  init();
})();
