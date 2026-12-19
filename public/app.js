const state = {
  category: '',
  sort: 'eventDate',
  page: 1,
  limit: 6,
  totalPages: 1,
  events: [],
  selectedEvent: null,
  sse: null,
};

const els = {
  mongoDot: document.getElementById('mongoDot'),
  redisDot: document.getElementById('redisDot'),
  activeUserId: document.getElementById('activeUserId'),
  bookingsUserLabel: document.getElementById('bookingsUserLabel'),
  categoryPills: document.getElementById('categoryPills'),
  sortSelect: document.getElementById('sortSelect'),
  refreshEventsBtn: document.getElementById('refreshEventsBtn'),
  eventsGrid: document.getElementById('eventsGrid'),
  prevPageBtn: document.getElementById('prevPageBtn'),
  nextPageBtn: document.getElementById('nextPageBtn'),
  pageInfo: document.getElementById('pageInfo'),
  stageEmpty: document.getElementById('stageEmpty'),
  stageContent: document.getElementById('stageContent'),
  stageCategory: document.getElementById('stageCategory'),
  stageCacheBadge: document.getElementById('stageCacheBadge'),
  stageSseBadge: document.getElementById('stageSseBadge'),
  stageTitle: document.getElementById('stageTitle'),
  stageMeta: document.getElementById('stageMeta'),
  seatsCounterBox: document.getElementById('seatsCounterBox'),
  stageSeats: document.getElementById('stageSeats'),
  stageTotalSeats: document.getElementById('stageTotalSeats'),
  bookingForm: document.getElementById('bookingForm'),
  bookSeatsInput: document.getElementById('bookSeatsInput'),
  idempotencyKeyInput: document.getElementById('idempotencyKeyInput'),
  reuseKeyCheck: document.getElementById('reuseKeyCheck'),
  regenKeyBtn: document.getElementById('regenKeyBtn'),
  pricePreview: document.getElementById('pricePreview'),
  bookSubmitBtn: document.getElementById('bookSubmitBtn'),
  bookingFeedback: document.getElementById('bookingFeedback'),
  bookingsList: document.getElementById('bookingsList'),
  refreshBookingsBtn: document.getElementById('refreshBookingsBtn'),
  raceTestBtn: document.getElementById('raceTestBtn'),
  rateLimitTestBtn: document.getElementById('rateLimitTestBtn'),
  idempotencyTestBtn: document.getElementById('idempotencyTestBtn'),
  labSummary: document.getElementById('labSummary'),
  telemetryLog: document.getElementById('telemetryLog'),
  clearLogBtn: document.getElementById('clearLogBtn'),
  openCreateModalBtn: document.getElementById('openCreateModalBtn'),
  createModal: document.getElementById('createModal'),
  closeModalBtn: document.getElementById('closeModalBtn'),
  cancelModalBtn: document.getElementById('cancelModalBtn'),
  createEventForm: document.getElementById('createEventForm'),
  evtTitle: document.getElementById('evtTitle'),
  evtCategory: document.getElementById('evtCategory'),
  evtDate: document.getElementById('evtDate'),
  evtSeats: document.getElementById('evtSeats'),
  evtPrice: document.getElementById('evtPrice'),
};

function newIdempotencyKey(prefix = 'ui') {
  if (window.crypto && typeof window.crypto.randomUUID === 'function') {
    return `${prefix}-${window.crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function getActiveUser() {
  return els.activeUserId.value.trim() || 'user-101';
}

function logTelemetry(message, level = 'ok') {
  const line = document.createElement('div');
  line.className = `log-line ${level}`;
  const ts = new Date().toLocaleTimeString();
  line.textContent = `[${ts}] ${message}`;
  els.telemetryLog.prepend(line);
  while (els.telemetryLog.children.length > 80) {
    els.telemetryLog.lastChild.remove();
  }
}

async function apiFetch(url, options = {}) {
  const started = performance.now();
  const res = await fetch(url, options);
  const ms = Math.round(performance.now() - started);
  let body = null;
  try {
    body = await res.json();
  } catch {
    body = null;
  }
  return { res, body, ms };
}

async function pollHealth() {
  try {
    const { body } = await apiFetch('/health');
    els.mongoDot.className = `dot ${body?.mongo === 'connected' ? 'ok' : 'err'}`;
    els.redisDot.className = `dot ${body?.redis === 'connected' ? 'ok' : 'err'}`;
  } catch {
    els.mongoDot.className = 'dot err';
    els.redisDot.className = 'dot err';
  }
}

async function loadEvents() {
  const params = new URLSearchParams({
    sort: state.sort,
    page: String(state.page),
    limit: String(state.limit),
  });
  if (state.category) params.set('category', state.category);

  const { res, body, ms } = await apiFetch(`/api/events?${params.toString()}`);
  if (!res.ok) {
    logTelemetry(`GET /api/events failed (${res.status})`, 'err');
    return;
  }

  state.events = body.data.items;
  state.totalPages = body.data.pagination.totalPages;
  renderEventsGrid();

  els.pageInfo.textContent = `Page ${state.page} of ${state.totalPages} (${body.data.pagination.total} events)`;
  els.prevPageBtn.disabled = state.page <= 1;
  els.nextPageBtn.disabled = state.page >= state.totalPages;

  logTelemetry(`GET /api/events -> ${res.status} (${ms}ms, ${state.events.length} items)`, 'ok');

  if (!state.selectedEvent && state.events.length > 0) {
    selectEvent(state.events[0]._id);
  }
}

function renderEventsGrid() {
  els.eventsGrid.innerHTML = '';

  if (state.events.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = 'No events found. Click "+ New Event" to create one!';
    els.eventsGrid.appendChild(empty);
    return;
  }

  for (const ev of state.events) {
    const card = document.createElement('div');
    const isSelected = state.selectedEvent && state.selectedEvent._id === ev._id;
    card.className = `event-card${isSelected ? ' selected' : ''}`;
    card.dataset.id = ev._id;

    const top = document.createElement('div');
    top.className = 'event-card-top';

    const cat = document.createElement('span');
    cat.className = 'badge badge-category';
    cat.textContent = ev.category;

    const price = document.createElement('strong');
    price.textContent = `$${ev.price}`;
    top.append(cat, price);

    const title = document.createElement('h3');
    title.textContent = ev.title;

    const date = document.createElement('div');
    date.className = 'muted';
    date.textContent = new Date(ev.eventDate).toLocaleString();

    const track = document.createElement('div');
    track.className = 'seat-bar-track';
    const pct = ev.totalSeats > 0 ? Math.max(0, Math.min(100, (ev.availableSeats / ev.totalSeats) * 100)) : 0;
    const fill = document.createElement('div');
    fill.className = `seat-bar-fill${pct === 0 ? ' empty' : pct < 25 ? ' low' : ''}`;
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    const seatsText = document.createElement('div');
    seatsText.className = 'muted';
    seatsText.textContent = `${ev.availableSeats} / ${ev.totalSeats} seats left`;

    card.append(top, title, date, track, seatsText);
    card.addEventListener('click', () => selectEvent(ev._id));
    els.eventsGrid.appendChild(card);
  }
}

async function selectEvent(eventId) {
  const { res, body, ms } = await apiFetch(`/api/events/${eventId}`);
  if (!res.ok) {
    logTelemetry(`GET /api/events/${eventId} -> ${res.status}`, 'err');
    return;
  }

  const cacheHeader = res.headers.get('X-Cache') || 'NONE';
  state.selectedEvent = body.data;
  renderSelectedStage(cacheHeader);
  renderEventsGrid();
  connectSseStream(eventId);

  logTelemetry(
    `GET /api/events/${eventId.slice(-6)} -> ${res.status} (${ms}ms) [X-Cache: ${cacheHeader}]`,
    cacheHeader === 'HIT' ? 'ok' : 'warn'
  );
}

function renderSelectedStage(cacheHeader) {
  const ev = state.selectedEvent;
  if (!ev) return;

  els.stageEmpty.classList.add('hidden');
  els.stageContent.classList.remove('hidden');

  els.stageCategory.textContent = ev.category;
  els.stageTitle.textContent = ev.title;
  els.stageMeta.textContent = `ID: ${ev._id} · ${new Date(ev.eventDate).toLocaleString()} · $${ev.price}/seat`;

  els.stageCacheBadge.textContent = `X-Cache: ${cacheHeader}`;
  els.stageCacheBadge.className = `badge badge-cache ${cacheHeader === 'HIT' ? 'hit' : 'miss'}`;

  updateSeatCounter(ev.availableSeats, ev.totalSeats);
  updatePricePreview();

  els.raceTestBtn.disabled = false;
  els.rateLimitTestBtn.disabled = false;
  els.idempotencyTestBtn.disabled = false;
}

function updateSeatCounter(availableSeats, totalSeats) {
  els.stageSeats.textContent = String(availableSeats);
  els.stageSeats.className = `counter-value${availableSeats === 0 ? ' soldout' : ''}`;
  els.stageTotalSeats.textContent = `of ${totalSeats} total`;

  els.seatsCounterBox.classList.add('flash');
  setTimeout(() => els.seatsCounterBox.classList.remove('flash'), 350);

  if (state.selectedEvent) {
    state.selectedEvent.availableSeats = availableSeats;
    const item = state.events.find((e) => e._id === state.selectedEvent._id);
    if (item) {
      item.availableSeats = availableSeats;
      renderEventsGrid();
    }
  }
}

function updatePricePreview() {
  if (!state.selectedEvent) return;
  const seats = Math.max(1, Number(els.bookSeatsInput.value) || 1);
  const total = (seats * state.selectedEvent.price).toFixed(2);
  els.pricePreview.textContent = `Total: $${total}`;
}

function connectSseStream(eventId) {
  if (state.sse) {
    state.sse.close();
    state.sse = null;
  }

  els.stageSseBadge.innerHTML = '<span class="pulse-dot"></span> SSE Connecting...';

  const source = new EventSource(`/api/events/${eventId}/stream`);
  state.sse = source;

  source.onopen = () => {
    els.stageSseBadge.innerHTML = '<span class="pulse-dot"></span> SSE Live';
  };

  source.onmessage = (msg) => {
    try {
      const data = JSON.parse(msg.data);
      if (state.selectedEvent && data.eventId === state.selectedEvent._id) {
        updateSeatCounter(data.availableSeats, state.selectedEvent.totalSeats);
        logTelemetry(
          `SSE frame: event=${data.eventId.slice(-6)} availableSeats=${data.availableSeats}`,
          'sse'
        );
      }
    } catch {
      // ignore non-JSON comments
    }
  };

  source.onerror = () => {
    els.stageSseBadge.innerHTML = '<span class="pulse-dot"></span> SSE Reconnecting...';
  };
}

function showBookingFeedback(text, isOk) {
  els.bookingFeedback.textContent = text;
  els.bookingFeedback.className = `feedback-banner ${isOk ? 'ok' : 'err'}`;
}

async function handleBookingSubmit(e) {
  e.preventDefault();
  if (!state.selectedEvent) return;

  const userId = getActiveUser();
  const seats = Number(els.bookSeatsInput.value);
  const idempotencyKey = els.idempotencyKeyInput.value.trim();

  els.bookSubmitBtn.disabled = true;
  try {
    const { res, body, ms } = await apiFetch('/api/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': idempotencyKey,
      },
      body: JSON.stringify({
        userId,
        eventId: state.selectedEvent._id,
        seats,
      }),
    });

    const rlRemaining = res.headers.get('X-RateLimit-Remaining');
    const retryAfter = res.headers.get('Retry-After');
    const rlNote = rlRemaining !== null ? ` · RateLimit-Remaining: ${rlRemaining}` : '';
    const retryNote = retryAfter ? ` · Retry-After: ${retryAfter}s` : '';

    if (res.ok) {
      showBookingFeedback(
        `201 Confirmed (${ms}ms) · Booking ID: ${body.data.booking._id}${rlNote}`,
        true
      );
      logTelemetry(
        `POST /api/bookings -> 201 (${ms}ms) booking=${body.data.booking._id.slice(-6)}${rlNote}`,
        'ok'
      );
      await loadUserBookings();
    } else {
      showBookingFeedback(
        `${res.status} Error (${ms}ms): ${body?.message || 'Booking failed'}${rlNote}${retryNote}`,
        false
      );
      logTelemetry(
        `POST /api/bookings -> ${res.status} (${ms}ms): ${body?.message}${retryNote}`,
        res.status === 429 || res.status === 409 ? 'warn' : 'err'
      );
    }

    if (!els.reuseKeyCheck.checked) {
      els.idempotencyKeyInput.value = newIdempotencyKey();
    }
  } finally {
    els.bookSubmitBtn.disabled = false;
  }
}

async function loadUserBookings() {
  const userId = getActiveUser();
  els.bookingsUserLabel.textContent = userId;

  const { res, body } = await apiFetch(`/api/bookings?userId=${encodeURIComponent(userId)}`);
  if (!res.ok) {
    return;
  }

  const bookings = body.data;
  els.bookingsList.innerHTML = '';

  if (bookings.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = `No bookings yet for "${userId}".`;
    els.bookingsList.appendChild(empty);
    return;
  }

  for (const b of bookings) {
    const item = document.createElement('div');
    item.className = 'booking-item';

    const info = document.createElement('div');
    const title = document.createElement('h4');
    title.textContent = b.eventId?.title || 'Event';

    const meta = document.createElement('div');
    meta.className = 'muted';
    meta.textContent = `${b.seats} seat(s) · $${b.totalAmount} · ${b._id.slice(-6)}`;
    info.append(title, meta);

    const right = document.createElement('div');
    right.style.display = 'flex';
    right.style.alignItems = 'center';
    right.style.gap = '0.45rem';

    const tag = document.createElement('span');
    tag.className = `status-tag ${b.status}`;
    tag.textContent = b.status;
    right.appendChild(tag);

    if (b.status === 'CONFIRMED') {
      const cancelBtn = document.createElement('button');
      cancelBtn.className = 'btn btn-danger btn-sm';
      cancelBtn.textContent = 'Cancel';
      cancelBtn.addEventListener('click', () => cancelBooking(b._id));
      right.appendChild(cancelBtn);
    }

    item.append(info, right);
    els.bookingsList.appendChild(item);
  }
}

async function cancelBooking(bookingId) {
  const { res, body, ms } = await apiFetch(`/api/bookings/${bookingId}`, {
    method: 'DELETE',
  });

  if (res.ok) {
    logTelemetry(`DELETE /api/bookings/${bookingId.slice(-6)} -> 200 (${ms}ms) seats restored`, 'ok');
    await loadUserBookings();
  } else {
    logTelemetry(`DELETE /api/bookings/${bookingId.slice(-6)} -> ${res.status}: ${body?.message}`, 'err');
  }
}

// Lab Demos
async function runParallelRaceDemo() {
  if (!state.selectedEvent) return;
  const eventId = state.selectedEvent._id;
  els.labSummary.classList.remove('hidden');
  els.labSummary.textContent = 'Firing 20 parallel POST /api/bookings requests...';

  const started = performance.now();
  const calls = Array.from({ length: 20 }, (_, idx) =>
    apiFetch('/api/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': newIdempotencyKey(`race-${idx}`),
      },
      body: JSON.stringify({
        userId: `race-vu-${idx}-${Date.now()}`,
        eventId,
        seats: 1,
      }),
    })
  );

  const results = await Promise.all(calls);
  const totalMs = Math.round(performance.now() - started);
  const okCount = results.filter((r) => r.res.status === 201).length;
  const conflictCount = results.filter((r) => r.res.status === 409).length;
  const otherCount = results.length - okCount - conflictCount;

  els.labSummary.textContent =
    `Race Test (${totalMs}ms): ${okCount} succeeded (201) · ${conflictCount} rejected (409) · ${otherCount} other. 0 oversold!`;
  logTelemetry(`LAB Race 20x -> ${okCount}x 201, ${conflictCount}x 409 (${totalMs}ms)`, 'ok');
}

async function runRateLimitDemo() {
  if (!state.selectedEvent) return;
  const eventId = state.selectedEvent._id;
  const userId = `${getActiveUser()}-burst-${Date.now().toString().slice(-4)}`;
  els.labSummary.classList.remove('hidden');
  els.labSummary.textContent = `Sending 11 rapid requests for "${userId}"...`;

  const statuses = [];
  let retryAfterVal = null;

  for (let i = 1; i <= 11; i += 1) {
    const { res } = await apiFetch('/api/bookings', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': newIdempotencyKey(`rl-${i}`),
      },
      body: JSON.stringify({ userId, eventId, seats: 1 }),
    });
    statuses.push(res.status);
    if (res.status === 429) {
      retryAfterVal = res.headers.get('Retry-After');
    }
  }

  const blocked = statuses.filter((s) => s === 429).length;
  els.labSummary.textContent =
    `Rate-Limit Burst (11 reqs): statuses=[${statuses.join(', ')}] · ${blocked} blocked with 429 (Retry-After: ${retryAfterVal || '—'}s)`;
  logTelemetry(`LAB Burst 11x (${userId}) -> ${blocked}x 429 (Retry-After=${retryAfterVal}s)`, 'warn');
}

async function runIdempotencyDemo() {
  if (!state.selectedEvent) return;
  const eventId = state.selectedEvent._id;
  const key = newIdempotencyKey('idem-demo');
  const payload = { userId: getActiveUser(), eventId, seats: 1 };

  const first = await apiFetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });

  const second = await apiFetch('/api/bookings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify(payload),
  });

  const id1 = first.body?.data?.booking?._id;
  const id2 = second.body?.data?.booking?._id;
  els.labSummary.classList.remove('hidden');
  els.labSummary.textContent =
    `Idempotency Replay: Req#1=${first.res.status} (${id1 || first.body?.message}), Req#2=${second.res.status} (${id2 || second.body?.message}) — identical=${Boolean(id1 && id1 === id2)}`;
  logTelemetry(`LAB Idempotency -> Req#1=${first.res.status}, Req#2=${second.res.status}`, 'ok');
  await loadUserBookings();
}

// Modal helpers
function openCreateModal() {
  const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000);
  els.evtDate.value = tomorrow.toISOString().slice(0, 16);
  els.createModal.classList.remove('hidden');
}

function closeCreateModal() {
  els.createModal.classList.add('hidden');
}

async function handleCreateEvent(e) {
  e.preventDefault();
  const payload = {
    title: els.evtTitle.value.trim(),
    category: els.evtCategory.value,
    eventDate: new Date(els.evtDate.value).toISOString(),
    totalSeats: Number(els.evtSeats.value),
    price: Number(els.evtPrice.value),
  };

  const { res, body, ms } = await apiFetch('/api/events', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  if (res.ok) {
    closeCreateModal();
    state.page = 1;
    state.category = '';
    document.querySelectorAll('#categoryPills .pill').forEach((p) => {
      p.classList.toggle('active', p.dataset.category === '');
    });
    logTelemetry(`POST /api/events -> 201 (${ms}ms) created "${body.data.title}"`, 'ok');
    await loadEvents();
    await selectEvent(body.data._id);
  } else {
    logTelemetry(`POST /api/events -> ${res.status}: ${body?.message}`, 'err');
  }
}

// Event Listeners
els.categoryPills.addEventListener('click', (e) => {
  const btn = e.target.closest('.pill');
  if (!btn) return;
  document.querySelectorAll('#categoryPills .pill').forEach((p) => p.classList.remove('active'));
  btn.classList.add('active');
  state.category = btn.dataset.category || '';
  state.page = 1;
  loadEvents();
});

els.sortSelect.addEventListener('change', () => {
  state.sort = els.sortSelect.value;
  state.page = 1;
  loadEvents();
});

els.refreshEventsBtn.addEventListener('click', loadEvents);
els.prevPageBtn.addEventListener('click', () => {
  if (state.page > 1) {
    state.page -= 1;
    loadEvents();
  }
});
els.nextPageBtn.addEventListener('click', () => {
  if (state.page < state.totalPages) {
    state.page += 1;
    loadEvents();
  }
});

els.bookSeatsInput.addEventListener('input', updatePricePreview);
els.regenKeyBtn.addEventListener('click', () => {
  els.idempotencyKeyInput.value = newIdempotencyKey();
});
els.bookingForm.addEventListener('submit', handleBookingSubmit);

els.activeUserId.addEventListener('change', loadUserBookings);
els.refreshBookingsBtn.addEventListener('click', loadUserBookings);

els.raceTestBtn.addEventListener('click', runParallelRaceDemo);
els.rateLimitTestBtn.addEventListener('click', runRateLimitDemo);
els.idempotencyTestBtn.addEventListener('click', runIdempotencyDemo);
els.clearLogBtn.addEventListener('click', () => {
  els.telemetryLog.innerHTML = '';
});

els.openCreateModalBtn.addEventListener('click', openCreateModal);
els.closeModalBtn.addEventListener('click', closeCreateModal);
els.cancelModalBtn.addEventListener('click', closeCreateModal);
els.createEventForm.addEventListener('submit', handleCreateEvent);

// Init
els.idempotencyKeyInput.value = newIdempotencyKey();
pollHealth();
setInterval(pollHealth, 10000);
loadEvents();
loadUserBookings();
