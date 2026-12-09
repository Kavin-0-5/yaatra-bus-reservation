require('dotenv').config();

const path = require('path');
const { createHash, randomBytes, timingSafeEqual } = require('crypto');
const express = require('express');
const QRCode = require('qrcode');
const pool = require('./db');

const app = express();
const publicPath = path.join(__dirname, 'public');
const paymentModes = new Set(['UPI', 'Card', 'Net Banking']);
const genders = new Set(['Female', 'Male', 'Other', 'Prefer not to say']);
const idProofTypes = new Set(['Aadhaar', 'PAN', 'Driving License', 'Voter ID']);
const preferredSeatTypes = new Set(['Window', 'Aisle', 'Sleeper']);
const adminSessions = new Map();
const adminLoginAttempts = new Map();
const adminSessionLifetimeMs = 30 * 60 * 1000;
const adminLoginWindowMs = 15 * 60 * 1000;
const adminMaxLoginAttempts = 5;

function logDatabaseError(context, err) {
  const code = err.code ? ` (${err.code})` : '';
  console.error(`[mysql] ${context}${code}: ${err.message}`);
}

pool.on('error', (err) => {
  logDatabaseError('Connection pool error', err);
});

function isAdminPasswordValid(suppliedPassword) {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword) return false;
  const suppliedDigest = createHash('sha256').update(suppliedPassword).digest();
  const configuredDigest = createHash('sha256').update(configuredPassword).digest();
  return timingSafeEqual(suppliedDigest, configuredDigest);
}

function requireAdmin(req, res, next) {
  const authorization = req.get('authorization') || '';
  const token = authorization.startsWith('Bearer ')
    ? authorization.slice('Bearer '.length)
    : '';
  const expiresAt = adminSessions.get(token);
  if (!token || !expiresAt || expiresAt <= Date.now()) {
    if (token) adminSessions.delete(token);
    return res.status(401).json({ error: 'Admin login required' });
  }
  adminSessions.set(token, Date.now() + adminSessionLifetimeMs);
  req.adminToken = token;
  next();
}

app.use(express.json({ limit: '1mb' }));

app.get('/api/trips', async (req, res, next) => {
  const sourceValue = req.query.source;
  const destinationValue = req.query.destination;
  if (
    (sourceValue !== undefined && typeof sourceValue !== 'string')
    || (destinationValue !== undefined && typeof destinationValue !== 'string')
  ) {
    return res.status(400).json({ error: 'source and destination must each be a single city name' });
  }

  const filters = [];
  const values = [];
  const source = typeof sourceValue === 'string' ? sourceValue.trim() : '';
  const destination = typeof destinationValue === 'string' ? destinationValue.trim() : '';
  if (source) {
    filters.push('r.source_city = ?');
    values.push(source);
  }
  if (destination) {
    filters.push('r.destination_city = ?');
    values.push(destination);
  }

  try {
    const [rows] = await pool.execute(`
      SELECT
        t.trip_id,
        t.departure_time,
        t.arrival_time,
        t.fare,
        t.available_seats,
        b.bus_id,
        b.bus_number,
        b.operator_name,
        b.bus_type,
        b.total_seats,
        r.route_id,
        r.source_city,
        r.destination_city,
        r.distance_km,
        r.estimated_duration,
        d.driver_id,
        d.driver_name,
        d.phone AS driver_phone
      FROM Trip AS t
      JOIN Bus AS b ON b.bus_id = t.bus_id
      JOIN Route AS r ON r.route_id = t.route_id
      JOIN Driver AS d ON d.driver_id = t.driver_id
      ${filters.length ? `WHERE ${filters.join(' AND ')}` : ''}
      ORDER BY t.departure_time, t.trip_id
    `, values);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/trips/:tripId/validate-seat', async (req, res, next) => {
  const tripId = Number(req.params.tripId);
  const seatNumber = typeof req.query.seat === 'string'
    ? req.query.seat.trim().toUpperCase()
    : '';
  if (!Number.isSafeInteger(tripId) || tripId <= 0) {
    return res.status(400).json({ error: 'tripId must be a positive integer' });
  }
  if (!seatNumber || seatNumber.length > 10) {
    return res.status(400).json({ error: 'seat must contain 1 to 10 characters' });
  }

  try {
    const [rows] = await pool.execute(`
      SELECT
        trip.trip_id,
        trip.fare,
        trip.available_seats,
        bus.total_seats,
        (
          SELECT COUNT(*)
          FROM Booking AS booking
          WHERE booking.trip_id = trip.trip_id
            AND booking.booking_status = 'Confirmed'
        ) AS confirmed_bookings,
        EXISTS (
          SELECT 1
          FROM Booking AS booking
          WHERE booking.trip_id = trip.trip_id
            AND booking.seat_number = ?
            AND booking.booking_status = 'Confirmed'
        ) AS seat_booked
      FROM Trip AS trip
      JOIN Bus AS bus ON bus.bus_id = trip.bus_id
      WHERE trip.trip_id = ?
    `, [seatNumber, tripId]);
    if (!rows.length) {
      return res.status(404).json({ error: 'Trip not found' });
    }

    const row = rows[0];
    const availableSeats = Number(row.available_seats);
    const totalSeats = Number(row.total_seats);
    const confirmedBookings = Number(row.confirmed_bookings);
    const remainingCapacity = Math.max(
      0,
      Math.min(availableSeats, totalSeats - confirmedBookings)
    );
    const seatAvailable = Number(row.seat_booked) !== 1;
    res.json({
      trip_id: Number(row.trip_id),
      fare: row.fare,
      seat_number: seatNumber,
      available_seats: availableSeats,
      total_seats: totalSeats,
      confirmed_bookings: confirmedBookings,
      remaining_capacity: remainingCapacity,
      seat_available: seatAvailable,
      available: remainingCapacity > 0 && seatAvailable
    });
  } catch (err) {
    next(err);
  }
});

app.get('/api/upi/qr/:tripId', async (req, res, next) => {
  const tripId = Number(req.params.tripId);
  if (!Number.isSafeInteger(tripId) || tripId <= 0) {
    return res.status(400).json({ error: 'tripId must be a positive integer' });
  }

  try {
    const [rows] = await pool.execute(
      'SELECT fare FROM Trip WHERE trip_id = ?',
      [tripId]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Trip not found' });
    }

    const amount = typeof rows[0].fare === 'string'
      ? rows[0].fare
      : Number(rows[0].fare).toFixed(2);
    const uri = `upi://pay?pa=yaatra.ksrtc@okicici&pn=YaatraBus&am=${amount}&cu=INR`;
    const svg = await QRCode.toString(uri, {
      type: 'svg',
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 220,
      color: { dark: '#263345', light: '#ffffff' }
    });
    res.json({ uri, amount, svg });
  } catch (err) {
    next(err);
  }
});

app.get('/api/passengers', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        p.passenger_id,
        p.full_name,
        p.email,
        p.phone,
        p.gender,
        p.age,
        profile.profile_id,
        profile.id_proof_type,
        CASE
          WHEN profile.id_proof_number IS NULL THEN NULL
          ELSE CONCAT('********', RIGHT(profile.id_proof_number, 4))
        END AS id_proof_number,
        profile.preferred_seat_type
      FROM Passenger AS p
      LEFT JOIN Passenger_Profile AS profile
        ON profile.passenger_id = p.passenger_id
      ORDER BY p.full_name, p.passenger_id
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.get('/api/bookings', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(`
      SELECT
        booking.booking_id,
        booking.seat_number,
        booking.booking_date,
        booking.booking_status,
        passenger.passenger_id,
        passenger.full_name AS passenger_name,
        passenger.email AS passenger_email,
        passenger.phone AS passenger_phone,
        trip.trip_id,
        trip.departure_time,
        trip.arrival_time,
        trip.fare,
        bus.bus_id,
        bus.bus_number,
        bus.operator_name,
        bus.bus_type,
        route.route_id,
        route.source_city,
        route.destination_city,
        payment.payment_id,
        payment.amount AS payment_amount,
        payment.payment_mode,
        payment.payment_status,
        payment.transaction_reference,
        payment.paid_at
      FROM Booking AS booking
      JOIN Passenger AS passenger
        ON passenger.passenger_id = booking.passenger_id
      JOIN Trip AS trip ON trip.trip_id = booking.trip_id
      JOIN Bus AS bus ON bus.bus_id = trip.bus_id
      JOIN Route AS route ON route.route_id = trip.route_id
      LEFT JOIN Payment AS payment ON payment.booking_id = booking.booking_id
      ORDER BY booking.booking_date DESC, booking.booking_id DESC
    `);
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

app.delete('/api/bookings/:bookingId', async (req, res, next) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
    return res.status(400).json({ error: 'bookingId must be a positive integer' });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [bookingTrip] = await connection.execute(
      'SELECT trip_id FROM Booking WHERE booking_id = ?',
      [bookingId]
    );
    if (!bookingTrip.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Booking not found' });
    }

    const [trips] = await connection.execute(`
      SELECT trip.trip_id, trip.available_seats, bus.total_seats
      FROM Trip AS trip
      JOIN Bus AS bus ON bus.bus_id = trip.bus_id
      WHERE trip.trip_id = ?
      FOR UPDATE
    `, [bookingTrip[0].trip_id]);
    const [bookings] = await connection.execute(
      'SELECT booking_id, booking_status FROM Booking WHERE booking_id = ? FOR UPDATE',
      [bookingId]
    );
    if (!bookings.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Booking not found' });
    }

    await connection.execute('DELETE FROM Payment WHERE booking_id = ?', [bookingId]);
    const [result] = await connection.execute(
      'DELETE FROM Booking WHERE booking_id = ?',
      [bookingId]
    );
    if (result.affectedRows !== 1) {
      throw new Error('Booking could not be deleted');
    }

    if (bookings[0].booking_status === 'Confirmed') {
      await connection.execute(
        'UPDATE Trip SET available_seats = LEAST(?, available_seats + 1) WHERE trip_id = ?',
        [trips[0].total_seats, trips[0].trip_id]
      );
    }

    await connection.commit();
    transactionStarted = false;
    res.json({ message: 'Booking deleted successfully' });
  } catch (err) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error('Unable to rollback booking deletion:', rollbackError.message);
      }
    }
    next(err);
  } finally {
    if (connection) connection.release();
  }
});

app.post('/api/book', async (req, res, next) => {
  const body = req.body || {};
  const tripId = Number(body.trip_id);
  const seatNumber = typeof body.seat_number === 'string'
    ? body.seat_number.trim().toUpperCase()
    : '';
  const fullName = typeof body.full_name === 'string' ? body.full_name.trim() : '';
  const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  const phone = typeof body.phone === 'string' ? body.phone.trim() : '';
  const gender = typeof body.gender === 'string' ? body.gender.trim() : '';
  const age = Number(body.age);
  const idProofType = typeof body.id_proof_type === 'string' ? body.id_proof_type.trim() : '';
  const idProofNumber = typeof body.id_proof_number === 'string'
    ? body.id_proof_number.trim().toUpperCase()
    : '';
  const preferredSeatType = typeof body.preferred_seat_type === 'string'
    ? body.preferred_seat_type.trim()
    : '';
  const paymentMode = typeof body.payment_mode === 'string'
    ? body.payment_mode.trim()
    : '';

  if (!/^[A-Za-z\s]{2,80}$/.test(fullName)) {
    return res.status(400).json({ error: 'Full name must contain 2–80 letters and spaces only.' });
  }
  if (!/^[6-9]\d{9}$/.test(phone)) {
    return res.status(400).json({ error: 'Phone number must be exactly 10 digits and start with 6–9.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return res.status(400).json({ error: 'Enter a valid email address.' });
  }
  if (!Number.isInteger(age) || age < 1 || age > 120) {
    return res.status(400).json({ error: 'Age must be an integer between 1 and 120.' });
  }
  if (!genders.has(gender)) {
    return res.status(400).json({ error: 'Select a valid gender.' });
  }
  if (!idProofTypes.has(idProofType)) {
    return res.status(400).json({ error: 'Select a valid ID proof type.' });
  }
  const idProofPatterns = {
    Aadhaar: /^\d{12}$/,
    PAN: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
    'Driving License': /^[A-Z0-9-]{8,20}$/,
    'Voter ID': /^[A-Z0-9]{6,15}$/
  };
  if (!idProofPatterns[idProofType].test(idProofNumber)) {
    const formats = {
      Aadhaar: 'Aadhaar number must contain exactly 12 digits.',
      PAN: 'PAN must be 10 characters in the format ABCDE1234F.',
      'Driving License': 'Driving license must contain 8–20 letters, digits, or hyphens.',
      'Voter ID': 'Voter ID must contain 6–15 letters or digits.'
    };
    return res.status(400).json({ error: formats[idProofType] });
  }
  if (!preferredSeatTypes.has(preferredSeatType)) {
    return res.status(400).json({ error: 'Select a valid preferred seat type.' });
  }
  if (!Number.isSafeInteger(tripId) || tripId <= 0) {
    return res.status(400).json({ error: 'Select a valid trip.' });
  }
  if (!/^[A-Z0-9]{1,5}$/.test(seatNumber)) {
    return res.status(400).json({ error: 'Seat number must be 1–5 letters or digits, such as U1 or 12A.' });
  }
  if (!paymentModes.has(paymentMode)) {
    return res.status(400).json({ error: 'Select UPI, Credit / Debit Card, or NetBanking.' });
  }

  const transactionReference = `YTR-${randomBytes(8).toString('hex').toUpperCase()}`;
  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [trips] = await connection.execute(
      'SELECT fare, available_seats FROM Trip WHERE trip_id = ? FOR UPDATE',
      [tripId]
    );
    if (!trips.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Trip not found' });
    }
    if (Number(trips[0].available_seats) <= 0) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'No seats are available' });
    }

    const [occupiedSeats] = await connection.execute(
      `SELECT booking_id
       FROM Booking
       WHERE trip_id = ? AND seat_number = ? AND booking_status = 'Confirmed'
       FOR UPDATE`,
      [tripId, seatNumber]
    );
    if (occupiedSeats.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(400).json({ error: 'Seat is already booked on this trip' });
    }

    const [passengerResult] = await connection.execute(`
      INSERT INTO Passenger (full_name, email, phone, gender, age)
      VALUES (?, LOWER(TRIM(?)), ?, ?, ?)
      ON DUPLICATE KEY UPDATE
        passenger_id = LAST_INSERT_ID(passenger_id),
        full_name = VALUES(full_name),
        phone = VALUES(phone),
        gender = VALUES(gender),
        age = VALUES(age)
    `, [fullName, email, phone, gender, age]);
    const passengerId = passengerResult.insertId;

    await connection.execute(`
      INSERT INTO Passenger_Profile (
        passenger_id,
        id_proof_type,
        id_proof_number,
        emergency_contact,
        preferred_seat_type
      )
      VALUES (?, ?, ?, NULL, ?)
      ON DUPLICATE KEY UPDATE
        id_proof_type = VALUES(id_proof_type),
        id_proof_number = VALUES(id_proof_number),
        preferred_seat_type = VALUES(preferred_seat_type)
    `, [passengerId, idProofType, idProofNumber, preferredSeatType]);

    const [bookingResult] = await connection.execute(`
      INSERT INTO Booking (
        passenger_id,
        trip_id,
        seat_number,
        booking_date,
        booking_status
      )
      VALUES (?, ?, ?, CURRENT_TIMESTAMP, 'Confirmed')
    `, [passengerId, tripId, seatNumber]);

    await connection.execute(`
      INSERT INTO Payment (
        booking_id,
        amount,
        payment_mode,
        transaction_reference,
        payment_status,
        paid_at
      )
      VALUES (?, ?, ?, ?, 'Completed', CURRENT_TIMESTAMP)
    `, [bookingResult.insertId, trips[0].fare, paymentMode, transactionReference]);

    const [tripUpdate] = await connection.execute(
      'UPDATE Trip SET available_seats = available_seats - 1 WHERE trip_id = ? AND available_seats > 0',
      [tripId]
    );
    if (tripUpdate.affectedRows !== 1) {
      throw new Error('Trip seat availability could not be updated');
    }

    await connection.commit();
    transactionStarted = false;
    res.status(201).json({
      message: 'Bus ticket booked successfully',
      transaction_reference: transactionReference
    });
  } catch (err) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error('Unable to rollback booking creation:', rollbackError.message);
      }
    }
    if (err.sqlState === '45000') {
      return res.status(400).json({ error: err.message });
    }
    if (err.code === 'ER_DUP_ENTRY' && err.message.includes('uq_booking_active_seat')) {
      return res.status(400).json({ error: 'Seat is already booked on this trip' });
    }
    next(err);
  } finally {
    if (connection) connection.release();
  }
});

app.post('/api/cancel/:bookingId', async (req, res, next) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0) {
    return res.status(400).json({ error: 'bookingId must be a positive integer' });
  }

  let connection;
  let transactionStarted = false;
  try {
    connection = await pool.getConnection();
    await connection.beginTransaction();
    transactionStarted = true;

    const [bookingTrip] = await connection.execute(
      'SELECT trip_id FROM Booking WHERE booking_id = ?',
      [bookingId]
    );
    if (!bookingTrip.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Booking not found' });
    }

    const [trips] = await connection.execute(`
      SELECT trip.trip_id, bus.total_seats
      FROM Trip AS trip
      JOIN Bus AS bus ON bus.bus_id = trip.bus_id
      WHERE trip.trip_id = ?
      FOR UPDATE
    `, [bookingTrip[0].trip_id]);
    const [bookings] = await connection.execute(
      'SELECT booking_status FROM Booking WHERE booking_id = ? FOR UPDATE',
      [bookingId]
    );
    if (!bookings.length) {
      await connection.rollback();
      transactionStarted = false;
      return res.status(404).json({ error: 'Booking not found' });
    }

    if (bookings[0].booking_status === 'Confirmed') {
      await connection.execute(
        `UPDATE Booking
         SET booking_status = 'Cancelled'
         WHERE booking_id = ? AND booking_status = 'Confirmed'`,
        [bookingId]
      );
      await connection.execute(
        'UPDATE Trip SET available_seats = LEAST(?, available_seats + 1) WHERE trip_id = ?',
        [trips[0].total_seats, trips[0].trip_id]
      );
    }
    await connection.execute(
      `UPDATE Payment
       SET payment_status = 'Refunded'
       WHERE booking_id = ? AND payment_status = 'Completed'`,
      [bookingId]
    );

    await connection.commit();
    transactionStarted = false;
    res.json({ message: 'Bus ticket cancelled and payment refunded' });
  } catch (err) {
    if (transactionStarted) {
      try {
        await connection.rollback();
      } catch (rollbackError) {
        console.error('Unable to rollback booking cancellation:', rollbackError.message);
      }
    }
    next(err);
  } finally {
    if (connection) connection.release();
  }
});

app.post('/api/admin/login', (req, res) => {
  const configuredPassword = process.env.ADMIN_PASSWORD;
  if (!configuredPassword) {
    return res.status(503).json({ error: 'Admin password is not configured' });
  }

  const key = req.ip;
  const now = Date.now();
  const previous = adminLoginAttempts.get(key);
  const attempt = previous && now - previous.startedAt < adminLoginWindowMs
    ? previous
    : { startedAt: now, count: 0 };
  if (attempt.count >= adminMaxLoginAttempts) {
    const retryAfter = Math.ceil(
      (adminLoginWindowMs - (now - attempt.startedAt)) / 1000
    );
    res.set('Retry-After', String(retryAfter));
    adminLoginAttempts.set(key, attempt);
    return res.status(429).json({ error: 'Too many login attempts. Try again later.' });
  }

  const password = req.body && typeof req.body.password === 'string'
    ? req.body.password
    : '';
  if (!isAdminPasswordValid(password)) {
    attempt.count += 1;
    adminLoginAttempts.set(key, attempt);
    return res.status(401).json({ error: 'Access denied. Check the admin password.' });
  }

  adminLoginAttempts.delete(key);
  for (const [token, expiresAt] of adminSessions) {
    if (expiresAt <= now) adminSessions.delete(token);
  }
  const token = randomBytes(32).toString('hex');
  adminSessions.set(token, now + adminSessionLifetimeMs);
  res.json({ token, expires_in: adminSessionLifetimeMs / 1000 });
});

app.post('/api/admin/logout', requireAdmin, (req, res) => {
  adminSessions.delete(req.adminToken);
  res.json({ message: 'Admin session locked' });
});

const complexQueries = {
  1: {
    sql: `
      SELECT
        t.trip_id,
        b.bus_number,
        b.operator_name,
        b.bus_type,
        r.source_city,
        r.destination_city,
        t.departure_time,
        t.arrival_time,
        t.fare,
        t.available_seats
      FROM Trip AS t
      JOIN Bus AS b ON b.bus_id = t.bus_id
      JOIN Route AS r ON r.route_id = t.route_id
      WHERE r.source_city = ?
        AND r.destination_city = ?
        AND t.available_seats > 0
      ORDER BY t.departure_time
    `,
    values: (req) => [
      req.body && typeof req.body.source === 'string' && req.body.source.trim()
        ? req.body.source.trim()
        : 'Tumakuru',
      req.body && typeof req.body.destination === 'string' && req.body.destination.trim()
        ? req.body.destination.trim()
        : 'Bengaluru'
    ]
  },
  2: {
    sql: `
      SELECT
        p.passenger_id,
        p.full_name,
        p.email,
        COUNT(b.booking_id) AS confirmed_ticket_count
      FROM Passenger AS p
      JOIN Booking AS b ON b.passenger_id = p.passenger_id
      WHERE b.booking_status = 'Confirmed'
      GROUP BY p.passenger_id, p.full_name, p.email
      HAVING COUNT(b.booking_id) > 3
      ORDER BY confirmed_ticket_count DESC, p.full_name
    `
  },
  3: {
    sql: `
      WITH route_booking_counts AS (
        SELECT
          r.route_id,
          r.source_city,
          r.destination_city,
          COUNT(CASE
            WHEN b.booking_status = 'Confirmed' THEN b.booking_id
          END) AS confirmed_booking_count
        FROM Route AS r
        LEFT JOIN Trip AS t ON t.route_id = r.route_id
        LEFT JOIN Booking AS b ON b.trip_id = t.trip_id
        GROUP BY r.route_id, r.source_city, r.destination_city
      )
      SELECT
        route_id,
        source_city,
        destination_city,
        confirmed_booking_count
      FROM route_booking_counts
      WHERE confirmed_booking_count = (
        SELECT MAX(confirmed_booking_count)
        FROM route_booking_counts
      )
      ORDER BY source_city, destination_city
    `
  },
  4: {
    sql: `
      WITH bus_occupancy AS (
        SELECT
          b.bus_id,
          b.bus_number,
          b.operator_name,
          b.bus_type,
          COUNT(DISTINCT CASE
            WHEN bk.booking_status = 'Confirmed' THEN bk.booking_id
          END) AS confirmed_bookings,
          COUNT(DISTINCT t.trip_id) * b.total_seats AS total_trip_capacity,
          ROUND(
            100.0 * COUNT(DISTINCT CASE
              WHEN bk.booking_status = 'Confirmed' THEN bk.booking_id
            END)
            / NULLIF(COUNT(DISTINCT t.trip_id) * b.total_seats, 0),
            2
          ) AS occupancy_percentage
        FROM Bus AS b
        LEFT JOIN Trip AS t ON t.bus_id = b.bus_id
        LEFT JOIN Booking AS bk ON bk.trip_id = t.trip_id
        GROUP BY b.bus_id, b.bus_number, b.operator_name, b.bus_type, b.total_seats
      )
      SELECT
        bus_id,
        bus_number,
        operator_name,
        bus_type,
        confirmed_bookings,
        total_trip_capacity,
        occupancy_percentage
      FROM bus_occupancy
      WHERE occupancy_percentage = (
        SELECT MAX(occupancy_percentage)
        FROM bus_occupancy
      )
      ORDER BY bus_number
    `
  },
  5: {
    sql: `
      SELECT
        p.passenger_id,
        p.full_name,
        p.phone,
        b.booking_id,
        b.seat_number,
        r.source_city,
        r.destination_city,
        t.departure_time,
        b.booking_date
      FROM Booking AS b
      JOIN Passenger AS p ON p.passenger_id = b.passenger_id
      JOIN Trip AS t ON t.trip_id = b.trip_id
      JOIN Route AS r ON r.route_id = t.route_id
      WHERE b.booking_status = 'Cancelled'
      ORDER BY b.booking_date DESC
    `
  },
  6: {
    sql: `
      SELECT
        bus.bus_id,
        bus.bus_number,
        bus.operator_name,
        bus.bus_type,
        COALESCE(SUM(CASE
          WHEN payment.payment_status = 'Completed' THEN payment.amount
          ELSE 0
        END), 0.00) AS total_revenue
      FROM Bus AS bus
      LEFT JOIN Trip AS trip ON trip.bus_id = bus.bus_id
      LEFT JOIN Booking AS booking ON booking.trip_id = trip.trip_id
      LEFT JOIN Payment AS payment ON payment.booking_id = booking.booking_id
      GROUP BY bus.bus_id, bus.bus_number, bus.operator_name, bus.bus_type
      ORDER BY total_revenue DESC, bus.bus_number
    `
  },
  7: {
    sql: `
      WITH route_totals AS (
        SELECT
          r.route_id,
          r.source_city,
          r.destination_city,
          COUNT(DISTINCT CASE
            WHEN b.booking_status = 'Confirmed' THEN b.booking_id
          END) AS confirmed_booking_count,
          COALESCE(SUM(CASE
            WHEN p.payment_status = 'Completed' THEN p.amount
            ELSE 0
          END), 0.00) AS total_revenue
        FROM Route AS r
        LEFT JOIN Trip AS t ON t.route_id = r.route_id
        LEFT JOIN Booking AS b ON b.trip_id = t.trip_id
        LEFT JOIN Payment AS p ON p.booking_id = b.booking_id
        GROUP BY r.route_id, r.source_city, r.destination_city
      )
      SELECT
        route_id,
        source_city,
        destination_city,
        confirmed_booking_count,
        total_revenue
      FROM route_totals
      WHERE confirmed_booking_count = (
        SELECT MAX(confirmed_booking_count)
        FROM route_totals
      )
      ORDER BY source_city, destination_city
    `
  },
  8: {
    sql: `
      SELECT
        passenger.passenger_id,
        passenger.full_name,
        passenger.email,
        passenger.phone,
        booking.booking_id,
        booking.seat_number,
        booking.booking_status,
        trip.trip_id,
        trip.departure_time,
        bus.bus_number,
        bus.operator_name,
        bus.bus_type,
        route.source_city,
        route.destination_city,
        payment.amount,
        payment.payment_mode,
        payment.payment_status,
        payment.transaction_reference,
        payment.paid_at
      FROM Passenger AS passenger
      JOIN Booking AS booking ON booking.passenger_id = passenger.passenger_id
      JOIN Trip AS trip ON trip.trip_id = booking.trip_id
      JOIN Bus AS bus ON bus.bus_id = trip.bus_id
      JOIN Route AS route ON route.route_id = trip.route_id
      LEFT JOIN Payment AS payment ON payment.booking_id = booking.booking_id
      ORDER BY passenger.full_name, trip.departure_time
    `
  }
};

app.post('/api/admin/queries/:id', requireAdmin, async (req, res, next) => {
  const query = complexQueries[req.params.id];
  if (!Object.prototype.hasOwnProperty.call(complexQueries, req.params.id)) {
    return res.status(404).json({ error: 'Query ID must be between 1 and 8' });
  }

  try {
    const values = query.values ? query.values(req) : [];
    const [rows] = await pool.execute(query.sql, values);
    res.json({ rows, sql: query.sql.trim() });
  } catch (err) {
    next(err);
  }
});

app.use(express.static(publicPath));

app.get('*', (req, res, next) => {
  if (req.path === '/api' || req.path.startsWith('/api/')) {
    return next();
  }
  res.sendFile(path.join(publicPath, 'index.html'));
});

app.use((err, req, res, next) => {
  if (res.headersSent) {
    return next(err);
  }

  if (err.sqlState === '45000') {
    return res.status(400).json({ error: err.message });
  }

  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Request body must be valid JSON' });
  }

  if (err.code && /^(ER_|PROTOCOL_|ECONN)/.test(err.code)) {
    logDatabaseError('Database request failed', err);
  } else {
    console.error('Request failed:', err);
  }
  res.status(500).json({ error: 'Internal server error' });
});

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  let server;
  if (!process.env.VERCEL) {
    server = app.listen(port, () => {
      console.log(`Bus reservation API listening on http://localhost:${port}`);
    });

    server.on('error', (err) => {
      console.error(`[http] Unable to listen on port ${port}: ${err.message}`);
      process.exitCode = 1;
      pool.end().catch((poolError) => {
        logDatabaseError('Unable to close the connection pool', poolError);
      });
    });
  }

  try {
    const connection = await pool.getConnection();
    connection.release();
    console.log(`[mysql] Connected to ${process.env.DB_NAME || 'bus_reservation_db'}.`);
  } catch (err) {
    logDatabaseError(
      `Initial connection to ${process.env.DB_NAME || 'bus_reservation_db'} failed`,
      err
    );
  }

  return server;
}

if (!process.env.VERCEL && require.main === module) {
  startServer().catch(async (err) => {
    console.error('Unable to start the bus reservation API:', err.message);
    await pool.end();
    process.exitCode = 1;
  });
}

module.exports = app;
