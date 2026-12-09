const API_BASE = window.location.origin;

const queryCatalog = [
  {
    id: 1,
    title: 'Available buses between cities',
    description: 'Find trips between two cities that still have seats available.',
    hint: 'The SQL defaults to Tumakuru → Bengaluru. The API accepts ?source= and ?destination= overrides.',
    sql: ''
  },
  {
    id: 2,
    title: 'Passengers with more than three tickets',
    description: 'Count confirmed tickets for each passenger and show passengers with more than three.',
    hint: 'Cancelled tickets are not counted as current confirmed travel.',
    sql: ''
  },
  {
    id: 3,
    title: 'Most popular route',
    description: 'Find the route or routes with the highest number of confirmed bookings.',
    hint: 'Tied routes are returned together.',
    sql: ''
  },
  {
    id: 4,
    title: 'Buses with highest occupancy',
    description: 'Compare confirmed seats with the total capacity across each bus’s scheduled trips.',
    hint: 'Occupancy is measured across scheduled trips; tied buses are returned.',
    sql: ''
  },
  {
    id: 5,
    title: 'Cancelled tickets',
    description: 'Show passenger and trip details for cancelled tickets.',
    hint: 'Cancelled tickets remain in the booking history.',
    sql: ''
  },
  {
    id: 6,
    title: 'Revenue by bus',
    description: 'Sum completed payments for the trips operated by each bus.',
    hint: 'Refunded transactions are excluded from revenue.',
    sql: ''
  },
  {
    id: 7,
    title: 'Most booked route and revenue',
    description: 'Find the most frequently booked route and its completed-payment revenue.',
    hint: 'Tied routes are returned together; refunded amounts are excluded.',
    sql: ''
  },
  {
    id: 8,
    title: 'Passenger, bus, route and payment details',
    description: 'Inspect each passenger’s booking with its bus, route, and payment information.',
    hint: 'Payment fields are empty when a booking has no payment record.',
    sql: ''
  }
];

const state = {
  trips: [],
  fleetTrips: [],
  passengers: [],
  bookings: [],
  filters: { source: '', destination: '' },
  currentQueryId: 1,
  pendingPayment: null,
  paymentMethod: 'UPI',
  paymentOutcome: 'idle',
  paymentTimer: null,
  paymentSeconds: 180,
  paymentQrUrl: null,
  adminToken: null,
  bankAuthorized: false
};

const $ = (selector, root = document) => root.querySelector(selector);

function make(tag, className = '', text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text !== undefined) element.textContent = text;
  return element;
}

async function request(path, options = {}) {
  let response;
  try {
    response = await fetch(`${API_BASE}${path}`, {
      ...options,
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers
      }
    });
  } catch {
    throw new Error('Can’t reach the reservation service. Start the backend at http://localhost:3000.');
  }

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || `Request failed (${response.status})`);
    error.status = response.status;
    throw error;
  }
  return payload;
}

function setApiStatus(status) {
  $('#api-dot').classList.toggle('is-connected', status === 'connected');
  $('#api-dot').classList.toggle('is-error', status === 'error');
  $('#api-status').textContent = status === 'connected'
    ? 'Service connected'
    : status === 'error'
      ? 'Service unavailable'
      : 'Connecting';
}

function showMessage(element, message, type) {
  element.textContent = message;
  element.classList.remove('is-success', 'is-error');
  element.classList.add(type === 'success' ? 'is-success' : 'is-error');
  element.hidden = false;
}

function showGlobalToast(message, isError = false) {
  const toast = $('#global-toast');
  toast.textContent = message;
  toast.classList.toggle('is-error', isError);
  toast.hidden = false;
  window.clearTimeout(showGlobalToast.timer);
  showGlobalToast.timer = window.setTimeout(() => { toast.hidden = true; }, 4000);
}

function money(value) {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount)
    : '—';
}

function exactMoney(value) {
  const amount = Number(value);
  return Number.isFinite(amount)
    ? new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(amount)
    : '—';
}

function dateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return { date: String(value || '—'), time: '—' };
  return {
    date: new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(date),
    time: new Intl.DateTimeFormat('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true }).format(date)
  };
}

function shortDate(value) {
  return dateTime(value).date;
}

function renderStats() {
  $('#stat-trips').textContent = state.trips.length;
  $('#stat-seats').textContent = state.trips.reduce((total, trip) => total + Math.max(0, Number(trip.available_seats) || 0), 0);
  $('#stat-operators').textContent = new Set(state.trips.map((trip) => trip.operator_name)).size;
}

function renderCityOptions() {
  const cities = new Set();
  state.trips.forEach((trip) => {
    if (trip.source_city) cities.add(trip.source_city);
    if (trip.destination_city) cities.add(trip.destination_city);
  });
  const list = $('#city-list');
  list.replaceChildren();
  [...cities].sort().forEach((city) => list.append(make('option', '', city)));
}

function renderTripOptions() {
  const select = $('#trip-select');
  const previous = select.value;
  select.replaceChildren(new Option('Select a trip', ''));
  state.trips.forEach((trip) => {
    const time = dateTime(trip.departure_time).time;
    const seats = Number(trip.available_seats) || 0;
    const label = seats > 0
      ? `${trip.source_city} → ${trip.destination_city} · ${time} · ${trip.bus_type} · ${seats} seats left`
      : `${trip.source_city} → ${trip.destination_city} · ${time} · No seats are available`;
    const option = new Option(label, trip.trip_id);
    option.disabled = seats <= 0;
    select.add(option);
  });

  const selectedTrip = state.trips.find((trip) => String(trip.trip_id) === previous);
  if (selectedTrip && Number(selectedTrip.available_seats) > 0) {
    select.value = previous;
    $('#book-submit').disabled = false;
  } else {
    select.value = '';
    $('#book-submit').disabled = true;
    if (previous) {
      $('#selected-trip-summary').textContent = 'Choose a trip, enter passenger details, and select a seat.';
      $('#seat-availability').textContent = selectedTrip
        ? 'No seats are available. Choose another trip.'
        : 'The selected trip is not in the current results. Choose another trip.';
      $('#seat-availability').classList.remove('is-available');
      $('#seat-availability').classList.add('is-unavailable');
    }
  }
}

function initials(value) {
  return String(value || 'B')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join('');
}

function renderTrips() {
  const list = $('#trip-list');
  list.replaceChildren();
  $('#trip-count').textContent = `${state.trips.length} ${state.trips.length === 1 ? 'trip' : 'trips'}`;
  $('#trip-caption').textContent = state.filters.source || state.filters.destination
    ? `${state.filters.source || 'Any city'} → ${state.filters.destination || 'Any city'}`
    : 'Browse all scheduled departures.';

  if (!state.trips.length) {
    const empty = make('div', 'empty-state');
    empty.append(make('strong', '', 'No trips found for that route.'));
    empty.append(make('span', '', 'Try another city pair or clear the search.'));
    list.append(empty);
    renderTripOptions();
    return;
  }

  state.trips.forEach((trip) => {
    const seats = Math.max(0, Number(trip.available_seats) || 0);
    const card = make('article', 'trip-card');
    card.tabIndex = seats > 0 ? 0 : -1;
    card.setAttribute('aria-label', seats > 0
      ? `Select ${trip.source_city} to ${trip.destination_city}, ${seats} seats remaining`
      : `${trip.source_city} to ${trip.destination_city}. No seats are available.`);
    card.setAttribute('aria-disabled', String(seats <= 0));
    card.addEventListener('click', (event) => {
      if (seats > 0 && !event.target.closest('button')) selectTrip(trip);
    });
    card.addEventListener('keydown', (event) => {
      if (seats <= 0 || event.target !== card || !['Enter', ' '].includes(event.key)) return;
      event.preventDefault();
      selectTrip(trip);
    });
    const top = make('div', 'trip-card-top');
    const identity = make('div', 'bus-identity');
    identity.append(make('span', 'operator-mark', initials(trip.operator_name)));
    const identityCopy = make('div', 'bus-identity-copy');
    identityCopy.append(make('strong', '', trip.operator_name || 'Bus operator'));
    identityCopy.append(make('span', '', `${trip.bus_type || 'Bus'} · ${trip.bus_number || '—'}`));
    identity.append(identityCopy);

    const seatBadge = make('span', `seat-badge${seats === 0 ? ' is-full' : seats <= 5 ? ' is-low' : ''}`,
      seats === 0 ? 'No seats are available' : `${seats} seats left`);
    top.append(identity, seatBadge);

    const departure = dateTime(trip.departure_time);
    const arrival = dateTime(trip.arrival_time);
    const journey = make('div', 'journey-line');
    const from = make('div', 'journey-place');
    from.append(make('strong', '', departure.time));
    from.append(make('span', '', trip.source_city || 'Origin'));
    const connector = make('div', 'journey-connector', trip.estimated_duration || '');
    const to = make('div', 'journey-place');
    to.append(make('strong', '', arrival.time));
    to.append(make('span', '', trip.destination_city || 'Destination'));
    journey.append(from, connector, to);

    const bottom = make('div', 'trip-card-bottom');
    const facts = make('div', 'trip-facts');
    const driverFact = make('span');
    driverFact.append(document.createTextNode('Driver '), make('strong', '', trip.driver_name || '—'));
    const dateFact = make('span');
    dateFact.append(document.createTextNode('Date '), make('strong', '', departure.date));
    facts.append(driverFact, dateFact);

    const fare = make('div', 'trip-price');
    fare.append(make('span', '', 'ONE WAY'));
    fare.append(make('strong', '', money(trip.fare)));
    const bookButton = make('button', 'book-trip-button', 'Select Trip');
    bookButton.type = 'button';
    bookButton.disabled = seats <= 0;
    bookButton.addEventListener('click', () => selectTrip(trip));
    bottom.append(facts, fare, bookButton);

    card.append(top, journey, bottom);
    list.append(card);
  });
  renderTripOptions();
}

function selectTrip(trip, focus = true) {
  if (Number(trip.available_seats) <= 0) {
    $('#trip-select').value = '';
    $('#book-submit').disabled = true;
    $('#seat-availability').textContent = 'No seats are available. Choose another trip.';
    $('#seat-availability').classList.remove('is-available');
    $('#seat-availability').classList.add('is-unavailable');
    return;
  }
  $('#trip-select').value = String(trip.trip_id);
  $('#book-submit').disabled = false;
  $('#selected-trip-summary').textContent =
    `${trip.source_city} → ${trip.destination_city} · ${trip.bus_type} · ${money(trip.fare)}`;
  $('#seat-availability').textContent = `${Number(trip.available_seats) || 0} seats currently available. Availability is rechecked before payment.`;
  $('#seat-availability').classList.toggle('is-available', Number(trip.available_seats) > 0);
  $('#seat-availability').classList.toggle('is-unavailable', Number(trip.available_seats) <= 0);
  if (focus) {
    $('#book-form').scrollIntoView({ behavior: 'smooth', block: 'center' });
    $('#book-form').elements.full_name.focus({ preventScroll: true });
  }
}

function renderBookings() {
  const tbody = $('#booking-table');
  tbody.replaceChildren();
  $('#booking-count').textContent = `${state.bookings.length} ${state.bookings.length === 1 ? 'ticket' : 'tickets'}`;

  if (!state.bookings.length) {
    const row = make('tr');
    const cell = make('td', 'table-state', 'No bookings to show yet.');
    cell.colSpan = 8;
    row.append(cell);
    tbody.append(row);
    return;
  }

  state.bookings.forEach((booking) => {
    const row = make('tr');
    const passengerCell = make('td');
    passengerCell.append(make('span', 'cell-primary', booking.passenger_name || 'Passenger'));
    passengerCell.append(make('span', 'cell-secondary', booking.passenger_phone || ''));

    const route = make('td', 'journey-cell', `${booking.source_city} → ${booking.destination_city}`);
    const departureCell = make('td');
    departureCell.append(make('span', 'cell-primary', dateTime(booking.departure_time).time));
    departureCell.append(make('span', 'cell-secondary', shortDate(booking.departure_time)));
    const seatCell = make('td', 'seat-number', booking.seat_number || '—');
    const fareCell = make('td', '', money(booking.fare));

    const paymentCell = make('td');
    const paymentStatus = booking.payment_status || 'Pending';
    paymentCell.append(make('span', `status-pill ${statusClass(paymentStatus)}`, paymentStatus));
    const bookingCell = make('td');
    bookingCell.append(make('span', `status-pill ${statusClass(booking.booking_status)}`, booking.booking_status));
    const actionCell = make('td');
    const actions = make('div', 'booking-actions');
    const cancelButton = make('button', 'cancel-button',
      booking.booking_status === 'Confirmed' ? 'Cancel ticket' : 'Cancelled');
    cancelButton.type = 'button';
    cancelButton.disabled = booking.booking_status !== 'Confirmed';
    if (!cancelButton.disabled) {
      cancelButton.addEventListener('click', () => cancelBooking(booking.booking_id, cancelButton));
    }
    actions.append(cancelButton);
    const deleteButton = make('button', 'delete-button', 'Delete');
    deleteButton.type = 'button';
    deleteButton.addEventListener('click', () => deleteBooking(booking.booking_id, deleteButton));
    actions.append(deleteButton);
    actionCell.append(actions);
    row.append(passengerCell, route, departureCell, seatCell, fareCell, paymentCell, bookingCell, actionCell);
    tbody.append(row);
  });
}

function statusClass(value) {
  const normalized = String(value || '').toLowerCase();
  if (normalized === 'cancelled' || normalized === 'refunded' || normalized === 'failed') return 'is-cancelled';
  if (normalized === 'pending') return 'is-pending';
  return '';
}

function maskId(value) {
  const id = String(value || '');
  if (!id) return 'Not provided';
  return `${'•'.repeat(Math.min(8, Math.max(4, id.length - 4)))}${id.slice(-4)}`;
}

function renderPassengers() {
  const grid = $('#passenger-grid');
  grid.replaceChildren();
  $('#passenger-count').textContent = `${state.passengers.length} ${state.passengers.length === 1 ? 'passenger' : 'passengers'}`;

  if (!state.passengers.length) {
    grid.append(make('div', 'empty-state', 'No passenger profiles found.'));
    return;
  }

  state.passengers.forEach((passenger) => {
    const card = make('article', 'passenger-card');
    const top = make('div', 'passenger-card-top');
    top.append(make('span', 'passenger-avatar', initials(passenger.full_name)));
    const name = make('div');
    name.append(make('strong', '', passenger.full_name || 'Passenger'));
    name.append(make('span', '', `Passenger #${passenger.passenger_id} · Profile #${passenger.profile_id ?? '—'} · ${passenger.age ?? '—'} yrs`));
    top.append(name);

    const email = make('div', 'profile-detail');
    email.append(make('span', '', 'Email'));
    email.append(make('strong', '', passenger.email || '—'));
    const proof = make('div', 'profile-detail');
    proof.append(make('span', '', passenger.id_proof_type || 'ID proof'));
    proof.append(make('strong', '', maskId(passenger.id_proof_number)));
    card.append(top, email, proof);
    if (passenger.preferred_seat_type) {
      card.append(make('span', 'profile-seat', `${passenger.preferred_seat_type} seat preference`));
    }
    grid.append(card);
  });
}

function renderFleet() {
  const buses = [...new Map(state.fleetTrips.map((trip) => [trip.bus_id, trip])).values()];
  const drivers = [...new Map(state.fleetTrips.map((trip) => [trip.driver_id, trip])).values()];
  $('#bus-count').textContent = `${buses.length} buses`;
  $('#driver-count').textContent = `${drivers.length} drivers`;

  const busBody = $('#bus-table');
  busBody.replaceChildren();
  if (!buses.length) {
    const row = make('tr');
    const cell = make('td', 'table-state', 'No bus details found.');
    cell.colSpan = 4;
    row.append(cell);
    busBody.append(row);
  } else {
    buses.forEach((bus) => {
      const row = make('tr');
      row.append(make('td', 'cell-primary', bus.bus_number || '—'));
      row.append(make('td', '', bus.operator_name || '—'));
      row.append(make('td', '', bus.bus_type || '—'));
      row.append(make('td', '', bus.total_seats ?? '—'));
      busBody.append(row);
    });
  }

  const driverBody = $('#driver-table');
  driverBody.replaceChildren();
  if (!drivers.length) {
    const row = make('tr');
    const cell = make('td', 'table-state', 'No driver details found.');
    cell.colSpan = 3;
    row.append(cell);
    driverBody.append(row);
  } else {
    drivers.forEach((driver) => {
      const row = make('tr');
      row.append(make('td', 'cell-primary', driver.driver_name || '—'));
      row.append(make('td', '', driver.driver_phone || '—'));
      const assignedTrips = state.fleetTrips.filter((trip) => String(trip.driver_id) === String(driver.driver_id)).length;
      row.append(make('td', '', String(assignedTrips)));
      driverBody.append(row);
    });
  }
}

async function loadTrips(filters = state.filters) {
  state.filters = { ...filters };
  const params = new URLSearchParams();
  if (state.filters.source) params.set('source', state.filters.source);
  if (state.filters.destination) params.set('destination', state.filters.destination);
  const query = params.toString();
  state.trips = await request(`/api/trips${query ? `?${query}` : ''}`);
  if (!state.filters.source && !state.filters.destination) state.fleetTrips = state.trips;
  renderTrips();
  renderCityOptions();
  renderStats();
  renderFleet();
}

async function loadPassengers() {
  state.passengers = await request('/api/passengers');
  renderPassengers();
}

async function loadBookings() {
  state.bookings = await request('/api/bookings');
  renderBookings();
}

async function refreshPortal() {
  setApiStatus('connecting');
  const results = await Promise.allSettled([loadTrips(), loadPassengers(), loadBookings()]);
  const errors = results.filter((result) => result.status === 'rejected');
  setApiStatus(errors.length ? 'error' : 'connected');
  if (errors.length) {
    showGlobalToast(errors[0].reason.message, true);
    return false;
  }
  return true;
}

function showTab(tabName) {
  document.querySelectorAll('[data-tab]').forEach((tab) => {
    const selected = tab.dataset.tab === tabName;
    tab.classList.toggle('is-active', selected);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
  });
  document.querySelectorAll('[data-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.panel !== tabName;
  });
  if (tabName === 'queries') {
    const unlocked = Boolean(state.adminToken);
    $('#admin-login-gate').hidden = unlocked;
    $('#admin-query-content').hidden = !unlocked;
  }
}

function lockAdmin(message = '') {
  state.adminToken = null;
  queryCatalog.forEach((query) => { query.sql = ''; });
  $('#admin-login-gate').hidden = false;
  $('#admin-query-content').hidden = true;
  $('#admin-password').value = '';
  renderQueryDetails();
  const loginMessage = $('#admin-login-message');
  if (message) showMessage(loginMessage, message, 'error');
  else loginMessage.hidden = true;
}

async function loginAdmin(event) {
  event.preventDefault();
  const button = $('#admin-login-submit');
  button.disabled = true;
  $('#admin-login-message').hidden = true;
  try {
    const result = await request('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: $('#admin-password').value })
    });
    state.adminToken = result.token;
    $('#admin-login-gate').hidden = true;
    $('#admin-query-content').hidden = false;
    $('#admin-password').value = '';
    showGlobalToast('Admin Analytics unlocked for this browser session.');
  } catch (err) {
    showMessage($('#admin-login-message'), err.message, 'error');
  } finally {
    button.disabled = false;
  }
}

async function logoutAdmin() {
  const token = state.adminToken;
  try {
    if (token) {
      await request('/api/admin/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` }
      });
    }
    lockAdmin();
    showGlobalToast('Admin Analytics locked.');
  } catch (err) {
    lockAdmin(err.message);
  }
}

function renderQueryDetails() {
  const query = queryCatalog.find((item) => item.id === state.currentQueryId) || queryCatalog[0];
  $('#query-sql').textContent = query.sql || 'Run this protected query to reveal its SQL.';
  $('#query-summary').textContent = query.description;
  $('#query-hint').textContent = query.hint;
  $('#query-result-title').textContent = query.title;
  $('#query-result-caption').textContent = `Query ${String(query.id).padStart(2, '0')} · Ready to run`;
}

function renderQueryResults(rows, errorMessage = '') {
  const head = $('#query-head');
  const body = $('#query-body');
  head.replaceChildren();
  body.replaceChildren();
  $('#query-result-count').textContent = `${rows.length} ${rows.length === 1 ? 'row' : 'rows'}`;

  if (!rows.length) {
    const row = make('tr');
    const cell = make(
      'td',
      'table-state',
      errorMessage || 'The query completed successfully but returned no rows.'
    );
    cell.colSpan = 1;
    if (errorMessage) cell.classList.add('is-error');
    row.append(cell);
    body.append(row);
    return;
  }

  const columns = Object.keys(rows[0]);
  const header = make('tr');
  columns.forEach((column) => {
    header.append(make('th', '', column.replace(/_/g, ' ').toUpperCase()));
  });
  head.append(header);
  rows.forEach((result) => {
    const row = make('tr');
    columns.forEach((column) => {
      const value = result[column] === null || result[column] === undefined || result[column] === ''
        ? '—'
        : String(result[column]);
      row.append(make('td', '', value));
    });
    body.append(row);
  });
}

async function runQuery() {
  const query = queryCatalog.find((item) => item.id === state.currentQueryId);
  const button = $('#run-query');
  button.disabled = true;
  button.textContent = 'Running…';
  $('#query-result-caption').textContent = `Running query ${String(query.id).padStart(2, '0')}…`;
  try {
    const body = {};
    if (query.id === 1) {
      body.source = $('#source-city').value.trim();
      body.destination = $('#destination-city').value.trim();
    }
    const result = await request(`/api/admin/queries/${query.id}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${state.adminToken}` },
      body: JSON.stringify(body)
    });
    query.sql = result.sql;
    renderQueryDetails();
    renderQueryResults(result.rows);
    $('#query-result-caption').textContent = `Query ${String(query.id).padStart(2, '0')} · Completed successfully`;
  } catch (err) {
    if (err.status === 401) lockAdmin(err.message);
    renderQueryResults([], err.message);
    $('#query-result-caption').textContent = err.message;
    $('#query-result-count').textContent = 'Error';
  } finally {
    button.disabled = false;
    button.replaceChildren(document.createTextNode('Run query '), make('span', '', '▶'));
  }
}

function bookingErrorMessage(message) {
  if (/seat.*already|already.*seat/i.test(message)) return `Seat already booked — ${message}`;
  if (/no seats? (are )?available|no available seats|trip is full|sold out/i.test(message)) {
    return 'No seats are available';
  }
  return message;
}

async function validateSeatAvailability(tripId, seatNumber) {
  const selectedTrip = state.trips.find((trip) => String(trip.trip_id) === String(tripId));
  if (!selectedTrip) throw new Error('Select a trip before continuing.');
  if (Number(selectedTrip.available_seats) <= 0) {
    throw new Error('No seats are available');
  }
  if (!/^[A-Za-z0-9]{1,5}$/.test(seatNumber.trim())) {
    throw new Error('Seat number must be 1–5 letters or digits, such as U1 or 12A.');
  }
  const params = new URLSearchParams({ seat: seatNumber.trim().toUpperCase() });
  const validation = await request(
    `/api/trips/${encodeURIComponent(tripId)}/validate-seat?${params.toString()}`
  );
  const remaining = Number(validation.remaining_capacity);
  $('#seat-availability').textContent =
    `${remaining} seats remain after capacity and seat checks.`;
  $('#seat-availability').classList.toggle('is-available', validation.available);
  $('#seat-availability').classList.toggle('is-unavailable', !validation.available);
  if (!validation.seat_available) {
    throw new Error('Seat is already booked on this trip. Choose another seat.');
  }
  if (remaining <= 0) {
    throw new Error('No seats are available');
  }
  return {
    ...selectedTrip,
    fare: validation.fare,
    available_seats: validation.available_seats,
    remaining_capacity: remaining
  };
}

const paymentMethodIds = {
  UPI: 'upi',
  Card: 'card',
  'Net Banking': 'bank'
};

function setPaymentMethod(method, focus = false) {
  state.paymentMethod = method;
  Object.entries(paymentMethodIds).forEach(([value, suffix]) => {
    const selected = value === method;
    const tab = $(`#method-${suffix}`);
    tab.setAttribute('aria-selected', String(selected));
    tab.tabIndex = selected ? 0 : -1;
    $(`#method-panel-${suffix}`).hidden = !selected;
  });
  $('#payment-complete').textContent = method === 'UPI' ? 'Verify & Pay' : 'Complete Payment';
  if (method === 'UPI' && state.pendingPayment) loadPaymentQr(state.pendingPayment);
  if (focus) $(`#method-${paymentMethodIds[method]}`).focus();
}

function updatePaymentProgress(stage, reference = '') {
  const progress = {
    waiting: [
      ['is-complete', 'Request created'],
      ['is-current', 'Awaiting approval'],
      ['', 'Awaiting confirmation']
    ],
    processing: [
      ['is-complete', 'Request created'],
      ['is-current', 'Bank/payment provider is processing'],
      ['', 'Awaiting confirmation']
    ],
    complete: [
      ['is-complete', 'Request created'],
      ['is-complete', 'Demo authorization received'],
      ['is-complete', reference || 'Payment recorded']
    ],
    failed: [
      ['is-complete', 'Request created'],
      ['is-error', 'Payment was not approved'],
      ['', 'No booking was written']
    ],
    expired: [
      ['is-complete', 'Request created'],
      ['is-error', 'Payment session expired'],
      ['', 'No booking was written']
    ]
  }[stage];

  progress.forEach(([className, caption], index) => {
    const step = $(`#payment-step-${index + 1}`);
    step.classList.remove('is-complete', 'is-current', 'is-error');
    if (className) step.classList.add(className);
    $('small', step).textContent = caption;
  });
}

function showPaymentStatus(message, type = 'info') {
  const status = $('#payment-status');
  status.textContent = message;
  status.classList.toggle('is-error', type === 'error');
  status.classList.toggle('is-success', type === 'success');
  status.hidden = false;
}

function stopPaymentCountdown() {
  if (state.paymentTimer !== null) {
    window.clearInterval(state.paymentTimer);
    state.paymentTimer = null;
  }
}

function updatePaymentCountdown() {
  const minutes = Math.floor(state.paymentSeconds / 60);
  const seconds = state.paymentSeconds % 60;
  $('#payment-countdown').textContent =
    `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function expirePaymentSession() {
  if (state.paymentOutcome !== 'pending') return;
  state.paymentOutcome = 'expired';
  stopPaymentCountdown();
  $('#payment-countdown').textContent = '00:00';
  updatePaymentProgress('expired');
  showPaymentStatus('The payment session expired. No booking was written.', 'error');
  $('#payment-complete').disabled = true;
  $('#payment-cancel').textContent = 'Close checkout';
}

function startPaymentCountdown() {
  stopPaymentCountdown();
  state.paymentSeconds = 180;
  updatePaymentCountdown();
  state.paymentTimer = window.setInterval(() => {
    state.paymentSeconds = Math.max(0, state.paymentSeconds - 1);
    updatePaymentCountdown();
    if (state.paymentSeconds === 0) expirePaymentSession();
  }, 1000);
}

async function loadPaymentQr(booking) {
  const loading = $('#payment-qr-loading');
  try {
    const result = await request(`/api/upi/qr/${encodeURIComponent(booking.trip_id)}`);
    if (state.pendingPayment !== booking || !$('#payment-modal').open) return;
    booking.fare = result.amount;
    $('#payment-amount').textContent = exactMoney(result.amount);
    $('#payment-upi-uri').textContent = result.uri;
    if (state.paymentQrUrl) URL.revokeObjectURL(state.paymentQrUrl);
    state.paymentQrUrl = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' }));
    $('#payment-qr-image').src = state.paymentQrUrl;
    $('#payment-qr-image').hidden = false;
    loading.hidden = true;
  } catch (err) {
    if (state.pendingPayment !== booking || !$('#payment-modal').open) return;
    loading.textContent = `QR unavailable: ${err.message}`;
    loading.classList.add('is-error');
  }
}

function openPaymentGateway(booking, paymentMode) {
  state.pendingPayment = booking;
  state.paymentOutcome = 'pending';
  state.bankAuthorized = false;
  $('#payment-passenger').textContent = booking.passenger.full_name;
  $('#payment-route').textContent = `${booking.trip.source_city} → ${booking.trip.destination_city}`;
  $('#payment-seat').textContent = booking.seat_number;
  $('#payment-capacity').textContent = String(booking.trip.remaining_capacity);
  $('#payment-amount').textContent = exactMoney(booking.trip.fare);
  $('#payment-countdown').textContent = '03:00';
  $('#payment-status').hidden = true;
  $('#payment-status').classList.remove('is-error', 'is-success');
  $('#payment-receipt').hidden = true;
  $('#payment-actions').hidden = false;
  $('#payment-done').hidden = true;
  $('#payment-complete').disabled = false;
  $('#payment-cancel').disabled = false;
  $('#payment-cancel').textContent = 'Cancel / Fail Payment';
  $('#payment-close').disabled = false;
  $('#payment-upi-id').value = '';
  $('#card-number').value = '';
  $('#card-expiry').value = '';
  $('#card-cvv').value = '';
  $('#cardholder-name').value = '';
  $('#bank-select').value = '';
  $('#bank-status').textContent = 'Choose a bank, then authorize the simulated bank login.';
  $('#bank-authorize').disabled = false;
  $('#bank-authorize').textContent = 'Authorize demo bank session';
  $('#payment-qr-image').hidden = true;
  $('#payment-qr-image').removeAttribute('src');
  $('#payment-qr-loading').textContent = 'Preparing QR code…';
  $('#payment-qr-loading').classList.remove('is-error');
  $('#payment-upi-uri').textContent = '';
  updatePaymentProgress('waiting');
  $('#payment-modal').showModal();
  setPaymentMethod(paymentMode);
  startPaymentCountdown();
}

function validUpiId(value) {
  return /^[a-z0-9][a-z0-9._+-]{0,62}@(okicici|ybl|oksbi)$/i.test(value.trim());
}

function validCardNumber(value) {
  const digits = value.replace(/\D/g, '');
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  let doubleDigit = false;
  for (let index = digits.length - 1; index >= 0; index -= 1) {
    let digit = Number(digits[index]);
    if (doubleDigit) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
    doubleDigit = !doubleDigit;
  }
  return sum % 10 === 0;
}

function validCardExpiry(value) {
  const match = /^(0[1-9]|1[0-2])\/(\d{2})$/.exec(value.trim());
  if (!match) return false;
  const month = Number(match[1]);
  const year = 2000 + Number(match[2]);
  const now = new Date();
  return year > now.getFullYear()
    || (year === now.getFullYear() && month >= now.getMonth() + 1);
}

function validatePaymentMethod() {
  if (state.paymentMethod === 'UPI') {
    if (!validUpiId($('#payment-upi-id').value)) {
      $('#payment-upi-id').focus();
      throw new Error('Enter a valid UPI ID ending in @okicici, @ybl, or @oksbi.');
    }
  } else if (state.paymentMethod === 'Card') {
    if (!validCardNumber($('#card-number').value)) {
      $('#card-number').focus();
      throw new Error('Enter a valid 13–19 digit card number.');
    }
    if (!validCardExpiry($('#card-expiry').value)) {
      $('#card-expiry').focus();
      throw new Error('Enter an unexpired card expiry in MM/YY format.');
    }
    if (!/^\d{3,4}$/.test($('#card-cvv').value)) {
      $('#card-cvv').focus();
      throw new Error('CVV must contain 3 or 4 digits.');
    }
    if ($('#cardholder-name').value.trim().length < 2) {
      $('#cardholder-name').focus();
      throw new Error('Enter the cardholder name.');
    }
  } else if (!state.bankAuthorized) {
    throw new Error('Authorize the simulated bank login before completing payment.');
  }
}

async function refreshAfterBooking() {
  const results = await Promise.allSettled([
    loadTrips(state.filters),
    loadPassengers(),
    loadBookings()
  ]);
  const failed = results.find((result) => result.status === 'rejected');
  if (failed) {
    showGlobalToast(
      `Booking confirmed, but the live view could not refresh: ${failed.reason.message}`,
      true
    );
  }
}

async function completePayment() {
  const booking = state.pendingPayment;
  if (!booking || state.paymentOutcome !== 'pending') return;
  try {
    validatePaymentMethod();
  } catch (err) {
    showPaymentStatus(err.message, 'error');
    return;
  }

  state.paymentOutcome = 'processing';
  stopPaymentCountdown();
  $('#payment-countdown').textContent = 'PROCESSING';
  $('#payment-complete').disabled = true;
  $('#payment-cancel').disabled = true;
  $('#payment-close').disabled = true;
  updatePaymentProgress('processing');
  showPaymentStatus(
    state.paymentMethod === 'Net Banking'
      ? 'Your selected bank is processing this simulated approval…'
      : 'The payment provider is processing this simulated approval…'
  );

  try {
    await new Promise((resolve) => window.setTimeout(resolve, 650));
    const passenger = booking.passenger;
    const result = await request('/api/book', {
      method: 'POST',
      body: JSON.stringify({
        ...passenger,
        trip_id: booking.trip.trip_id,
        seat_number: booking.seat_number,
        payment_mode: state.paymentMethod
      })
    });
    const reference = result.transaction_reference;
    state.paymentOutcome = 'success';
    $('#payment-countdown').textContent = 'PAID';
    updatePaymentProgress('complete', reference);
    $('#payment-reference').textContent = reference;
    $('#payment-receipt').hidden = false;
    $('#payment-actions').hidden = true;
    $('#payment-done').hidden = false;
    $('#payment-close').disabled = false;
    showPaymentStatus('Demo payment approved. Your booking is confirmed.', 'success');
    $('#card-number').value = '';
    $('#card-expiry').value = '';
    $('#card-cvv').value = '';
    $('#cardholder-name').value = '';
    $('#book-form').elements.seat_number.value = '';
    for (const name of [
      'full_name', 'email', 'phone', 'gender', 'age', 'id_proof_type',
      'id_proof_number', 'preferred_seat_type'
    ]) {
      $('#book-form').elements[name].value = '';
    }
    await refreshAfterBooking();
  } catch (err) {
    state.paymentOutcome = 'failed';
    $('#payment-countdown').textContent = 'FAILED';
    updatePaymentProgress('failed');
    showPaymentStatus(`${bookingErrorMessage(err.message)} No booking was confirmed.`, 'error');
    $('#payment-complete').disabled = true;
    $('#payment-cancel').disabled = false;
    $('#payment-cancel').textContent = 'Close checkout';
    $('#payment-close').disabled = false;
  }
}

function cancelPaymentCheckout() {
  if (state.paymentOutcome === 'processing') return;
  if (state.paymentOutcome === 'pending') state.paymentOutcome = 'cancelled';
  stopPaymentCountdown();
  if ($('#payment-modal').open) $('#payment-modal').close();
}

async function cancelBooking(bookingId, button) {
  button.disabled = true;
  button.textContent = 'Cancelling…';
  const message = $('#booking-action-message');
  message.hidden = true;
  try {
    const result = await request(`/api/cancel/${encodeURIComponent(bookingId)}`, { method: 'POST' });
    showMessage(message, result.message || 'Ticket cancelled and payment refunded.', 'success');
    await Promise.all([loadBookings(), loadTrips(state.filters)]);
  } catch (err) {
    showMessage(message, err.message, 'error');
    button.disabled = false;
    button.textContent = 'Cancel ticket';
  }
}

async function deleteBooking(bookingId, button) {
  if (!window.confirm('Delete this booking and its payment record?')) return;
  button.disabled = true;
  button.textContent = 'Deleting…';
  const message = $('#booking-action-message');
  message.hidden = true;
  try {
    const result = await request(`/api/bookings/${encodeURIComponent(bookingId)}`, {
      method: 'DELETE'
    });
    await Promise.all([loadBookings(), loadTrips(state.filters)]);
    showMessage(message, result.message || 'Booking deleted and payment removed.', 'success');
  } catch (err) {
    showMessage(message, err.message, 'error');
    button.disabled = false;
    button.textContent = 'Delete';
  }
}

function initializeTabs() {
  document.querySelectorAll('[data-tab]').forEach((tab) => {
    tab.addEventListener('click', () => showTab(tab.dataset.tab));
    tab.addEventListener('keydown', (event) => {
      if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      const tabs = [...document.querySelectorAll('[data-tab]')];
      const index = tabs.indexOf(tab);
      const offset = event.key === 'ArrowRight' ? 1 : -1;
      const next = tabs[(index + offset + tabs.length) % tabs.length];
      next.focus();
      showTab(next.dataset.tab);
    });
  });
}

$('#search-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = $('.search-submit');
  const formData = new FormData(event.currentTarget);
  const filters = {
    source: String(formData.get('source') || '').trim(),
    destination: String(formData.get('destination') || '').trim()
  };
  button.disabled = true;
  button.textContent = 'Searching…';
  try {
    await loadTrips(filters);
    setApiStatus('connected');
  } catch (err) {
    setApiStatus('error');
    showGlobalToast(err.message, true);
  } finally {
    button.disabled = false;
    button.replaceChildren(document.createTextNode('Search buses '), make('span', '', '→'));
  }
});

$('#swap-cities').addEventListener('click', () => {
  const source = $('#source-city');
  const destination = $('#destination-city');
  [source.value, destination.value] = [destination.value, source.value];
  $('#search-form').requestSubmit();
});

$('#show-all-trips').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  $('#source-city').value = '';
  $('#destination-city').value = '';
  button.textContent = 'Refreshing…';
  try {
    await loadTrips({ source: '', destination: '' });
    setApiStatus('connected');
  } catch (err) {
    setApiStatus('error');
    showGlobalToast(err.message, true);
  } finally {
    button.disabled = false;
    button.replaceChildren(document.createTextNode('Refresh / Show All '), make('span', '', '↻'));
  }
});

$('#trip-select').addEventListener('change', () => {
  const trip = state.trips.find((item) => String(item.trip_id) === $('#trip-select').value);
  if (trip) {
    selectTrip(trip, false);
  } else {
    $('#selected-trip-summary').textContent = 'Choose a trip, enter passenger details, and select a seat.';
    $('#seat-availability').textContent = 'Select a trip to see remaining seats.';
    $('#seat-availability').classList.remove('is-available', 'is-unavailable');
    $('#book-submit').disabled = true;
  }
});

document.querySelectorAll('.payment-method-switch [role="tab"]').forEach((tab) => {
  tab.addEventListener('click', () => {
    const method = Object.keys(paymentMethodIds)
      .find((value) => `method-${paymentMethodIds[value]}` === tab.id);
    if (method) setPaymentMethod(method);
  });
  tab.addEventListener('keydown', (event) => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    event.preventDefault();
    const tabs = [...document.querySelectorAll('.payment-method-switch [role="tab"]')];
    const index = tabs.indexOf(tab);
    const offset = event.key === 'ArrowRight' ? 1 : -1;
    const next = tabs[(index + offset + tabs.length) % tabs.length];
    const method = Object.keys(paymentMethodIds)
      .find((value) => `method-${paymentMethodIds[value]}` === next.id);
    if (method) setPaymentMethod(method, true);
  });
});
$('#bank-select').addEventListener('change', () => {
  state.bankAuthorized = false;
  $('#bank-status').textContent = 'Authorize the simulated bank login to continue.';
});
$('#bank-authorize').addEventListener('click', () => {
  const bank = $('#bank-select').value;
  if (!bank) {
    showPaymentStatus('Select a bank before authorizing the demo session.', 'error');
    $('#bank-select').focus();
    return;
  }
  state.bankAuthorized = true;
  $('#bank-status').textContent = `Simulated ${bank} login approved. No credentials were collected.`;
  showPaymentStatus(`${bank} demo session authorized. Continue to complete payment.`, 'success');
});
$('#payment-complete').addEventListener('click', completePayment);
$('#payment-cancel').addEventListener('click', cancelPaymentCheckout);
$('#payment-close').addEventListener('click', cancelPaymentCheckout);
$('#payment-done').addEventListener('click', () => $('#payment-modal').close());
$('#payment-modal').addEventListener('cancel', (event) => {
  if (state.paymentOutcome === 'processing') event.preventDefault();
  else if (state.paymentOutcome === 'pending') state.paymentOutcome = 'cancelled';
});
$('#payment-modal').addEventListener('click', (event) => {
  if (event.target === $('#payment-modal')) cancelPaymentCheckout();
});
$('#payment-modal').addEventListener('close', () => {
  stopPaymentCountdown();
  if (['cancelled', 'expired', 'failed'].includes(state.paymentOutcome)) {
    showMessage($('#book-message'), 'Payment was not completed. No booking was written.', 'error');
  }
  if (state.paymentQrUrl) {
    URL.revokeObjectURL(state.paymentQrUrl);
    state.paymentQrUrl = null;
  }
  $('#card-number').value = '';
  $('#card-expiry').value = '';
  $('#card-cvv').value = '';
  $('#cardholder-name').value = '';
  $('#payment-upi-id').value = '';
  state.pendingPayment = null;
  state.paymentOutcome = 'idle';
  state.bankAuthorized = false;
});

const bookingFieldErrorIds = {
  full_name: 'full-name-error',
  email: 'email-error',
  phone: 'phone-error',
  age: 'age-error',
  id_proof_number: 'id-proof-error',
  seat_number: 'seat-number-error'
};
const idProofPatterns = {
  Aadhaar: /^\d{12}$/,
  PAN: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  'Driving License': /^[A-Z0-9-]{8,20}$/,
  'Voter ID': /^[A-Z0-9]{6,15}$/
};

function bookingFieldError(field, form) {
  const value = field.value.trim();
  switch (field.name) {
    case 'full_name':
      return /^[A-Za-z\s]{2,80}$/.test(value)
        ? ''
        : 'Full name must contain 2–80 letters and spaces only.';
    case 'email':
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)
        ? ''
        : 'Enter a valid email address.';
    case 'phone':
      return /^[6-9]\d{9}$/.test(value)
        ? ''
        : 'Phone number must be exactly 10 digits and start with 6–9.';
    case 'age':
      return /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= 120
        ? ''
        : 'Age must be an integer between 1 and 120.';
    case 'id_proof_number': {
      const proofType = form.elements.id_proof_type.value;
      if (!idProofPatterns[proofType]) return 'Select an ID proof type first.';
      if (idProofPatterns[proofType].test(value.toUpperCase())) return '';
      return {
        Aadhaar: 'Aadhaar number must contain exactly 12 digits.',
        PAN: 'PAN must be 10 characters in the format ABCDE1234F.',
        'Driving License': 'Driving license must contain 8–20 letters, digits, or hyphens.',
        'Voter ID': 'Voter ID must contain 6–15 letters or digits.'
      }[proofType];
    }
    case 'seat_number':
      return /^[A-Za-z0-9]{1,5}$/.test(value)
        ? ''
        : 'Seat number must be 1–5 letters or digits, such as U1 or 12A.';
    default:
      return '';
  }
}

function updateBookingFieldValidation(field, form) {
  const error = bookingFieldError(field, form);
  const errorElement = document.getElementById(bookingFieldErrorIds[field.name]);
  field.setCustomValidity(error);
  field.classList.toggle('is-invalid', Boolean(error));
  field.setAttribute('aria-invalid', String(Boolean(error)));
  if (errorElement) {
    errorElement.textContent = error;
    errorElement.hidden = !error;
  }
  return !error;
}

function validateBookingForm(form) {
  const fields = Object.keys(bookingFieldErrorIds).map((name) => form.elements[name]);
  fields.forEach((field) => updateBookingFieldValidation(field, form));
  const invalidField = form.querySelector(':invalid');
  if (invalidField) {
    invalidField.focus();
    invalidField.reportValidity();
    return false;
  }
  return true;
}

const bookingForm = $('#book-form');
Object.keys(bookingFieldErrorIds).forEach((name) => {
  const field = bookingForm.elements[name];
  field.addEventListener('input', () => {
    if (name === 'id_proof_number' || name === 'seat_number') {
      field.value = field.value.toUpperCase();
    }
    updateBookingFieldValidation(field, bookingForm);
  });
  field.addEventListener('blur', () => updateBookingFieldValidation(field, bookingForm));
});
bookingForm.elements.id_proof_type.addEventListener('change', () => {
  const proofField = bookingForm.elements.id_proof_number;
  const limits = { Aadhaar: 12, PAN: 10, 'Driving License': 20, 'Voter ID': 15 };
  proofField.maxLength = limits[bookingForm.elements.id_proof_type.value] || 20;
  proofField.value = proofField.value.toUpperCase();
  updateBookingFieldValidation(proofField, bookingForm);
});

$('#book-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const button = $('#book-submit');
  const message = $('#book-message');
  if (!validateBookingForm(form)) {
    showMessage(message, 'Please correct the highlighted fields before continuing.', 'error');
    return;
  }
  button.disabled = true;
  button.textContent = 'Checking availability…';
  message.hidden = true;

  try {
    const tripId = Number(formData.get('trip_id'));
    const seatNumber = String(formData.get('seat_number') || '').trim().toUpperCase();
    const paymentMode = String(formData.get('payment_mode') || '');
    const passenger = {
      full_name: String(formData.get('full_name') || '').trim(),
      email: String(formData.get('email') || '').trim().toLowerCase(),
      phone: String(formData.get('phone') || '').trim(),
      gender: String(formData.get('gender') || ''),
      age: Number(formData.get('age')),
      id_proof_type: String(formData.get('id_proof_type') || ''),
      id_proof_number: String(formData.get('id_proof_number') || '').trim().toUpperCase(),
      preferred_seat_type: String(formData.get('preferred_seat_type') || '')
    };
    if (!['UPI', 'Card', 'Net Banking'].includes(paymentMode)) {
      throw new Error('Select UPI, Credit / Debit Card, or NetBanking.');
    }
    const trip = await validateSeatAvailability(tripId, seatNumber);
    openPaymentGateway({ passenger, trip, seat_number: seatNumber.toUpperCase() }, paymentMode);
  } catch (err) {
    showMessage(message, bookingErrorMessage(err.message), 'error');
  } finally {
    button.disabled = false;
    button.replaceChildren(document.createTextNode('Continue to payment '), make('span', '', '→'));
  }
});

$('#refresh-bookings').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    await Promise.all([loadBookings(), loadTrips(state.filters)]);
    showGlobalToast('Bookings and live seat availability refreshed.');
  } catch (err) {
    showGlobalToast(err.message, true);
  } finally {
    button.disabled = false;
  }
});

$('#query-select').addEventListener('change', (event) => {
  state.currentQueryId = Number(event.currentTarget.value);
  renderQueryDetails();
});
$('#run-query').addEventListener('click', runQuery);
$('#admin-login-form').addEventListener('submit', loginAdmin);
$('#admin-logout').addEventListener('click', logoutAdmin);

queryCatalog.forEach((query) => {
  $('#query-select').add(new Option(`${String(query.id).padStart(2, '0')} · ${query.title}`, query.id));
});
initializeTabs();
lockAdmin();
renderQueryDetails();
refreshPortal();
