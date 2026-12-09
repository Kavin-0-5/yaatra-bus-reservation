# Yaatra Bus Ticket Reservation System

A local bus reservation demo built with MySQL 8, Node.js/Express, and a
vanilla HTML/CSS/JavaScript frontend. The database is named
`bus_reservation_db`.

## Requirements

- MySQL 8.0.16 or later (for enforced `CHECK` constraints)
- Node.js 18 or later and npm
- MySQL Workbench or the MySQL command-line client

## Project layout

```text
database/
  01_schema.sql
  02_triggers_procedures.sql
  03_seed_data.sql
  04_queries.sql
backend/
  .env.example
  db.js
  server.js
frontend/
  index.html
  styles.css
  app.js
public/
  index.html
  styles.css
  app.js
vercel.json
```

## Database setup

Run the four SQL scripts in numerical order using MySQL Workbench or a MySQL
client connected as a user allowed to create databases and tables:

1. `database/01_schema.sql`
2. `database/02_triggers_procedures.sql`
3. `database/03_seed_data.sql`
4. `database/04_queries.sql` (optional; this is the query reference and
   demonstration script)

**Warning:** `01_schema.sql` starts with `DROP DATABASE IF EXISTS
bus_reservation_db`. Running it deletes and recreates the database, including
any bookings made during a demo. Back up any data you need first.

For example, from **Command Prompt (`cmd.exe`)** at the project root:

```bat
mysql -u root -p < database\01_schema.sql
mysql -u root -p < database\02_triggers_procedures.sql
mysql -u root -p < database\03_seed_data.sql
```

The client prompts for the MySQL password; do not put it in a command or this
README. In MySQL Workbench, open each script and execute it in the same order.
The trigger and procedure script uses `DELIMITER //`, so execute it as a
script rather than sending its individual statements one at a time.

The development seed clears all eight tables, then populates **only 4 buses,
4 drivers, 4 routes, and 4 future trips**. `Passenger`, `Passenger_Profile`,
`Booking`, and `Payment` are left empty. Trips start with
`available_seats = Bus.total_seats`. Rerunning the seed resets all demo
bookings and passengers, so never run it against data that must be retained.

Check the setup in MySQL:

```sql
USE bus_reservation_db;
SHOW TABLES;
SHOW TRIGGERS;
SHOW PROCEDURE STATUS WHERE Db = 'bus_reservation_db';
SELECT booking_status, COUNT(*) AS booking_count
FROM Booking
GROUP BY booking_status;
```

## Schema overview

The schema has eight InnoDB tables. Foreign keys preserve relationships;
`UNIQUE` and `CHECK` constraints enforce the stated cardinalities and valid
values.

| Table | Columns | Key relationships and constraints |
|---|---|---|
| `Passenger` | `passenger_id`, `full_name`, `email`, `phone`, `gender`, `age` | Primary key; unique email; valid name, phone, gender, and age checks |
| `Passenger_Profile` | `profile_id`, `passenger_id`, `id_proof_type`, `id_proof_number`, `emergency_contact`, `preferred_seat_type` | Primary key; unique `passenger_id` and FK to `Passenger` (one-to-one profile); Aadhaar, PAN, Driving License, and Voter ID proof types; emergency contact is optional because the booking form does not collect it |
| `Bus` | `bus_id`, `bus_number`, `operator_name`, `bus_type`, `total_seats` | Primary key; unique bus number; seat-capacity checks |
| `Driver` | `driver_id`, `driver_name`, `license_number`, `phone`, `experience_years` | Primary key; unique license number |
| `Route` | `route_id`, `source_city`, `destination_city`, `distance_km`, `estimated_duration` | Primary key; unique source/destination pair; distinct cities and positive distance/duration |
| `Trip` | `trip_id`, `bus_id`, `route_id`, `driver_id`, `departure_time`, `arrival_time`, `fare`, `available_seats` | Primary key; FKs to `Bus`, `Route`, and `Driver`; arrival after departure and positive fare |
| `Booking` | `booking_id`, `passenger_id`, `trip_id`, `seat_number`, `booking_date`, `booking_status`, `active_seat_number` | Primary key; FKs to `Passenger` and `Trip`; generated `active_seat_number` supports a unique `(trip_id, active_seat_number)` constraint so a confirmed seat is unique per trip while cancelled seats can be reused |
| `Payment` | `payment_id`, `booking_id`, `amount`, `payment_mode`, `transaction_reference`, `payment_status`, `paid_at` | Primary key; unique `booking_id` and transaction reference; FK to `Booking` with `ON DELETE CASCADE`; positive amount and supported online mode/status checks |

`Booking.active_seat_number` is a generated database column: it equals
`seat_number` while the booking is `Confirmed` and becomes `NULL` when
cancelled. Do not include it in inserts or API request bodies.

### Triggers and procedures

`database/02_triggers_procedures.sql` defines:

- `trg_before_booking_check`: locks the trip, checks both
  `Trip.available_seats` and the confirmed-booking count against bus capacity,
  then rejects sold-out or duplicate-seat requests with `SIGNAL SQLSTATE
  '45000'`.
- `trg_after_booking_insert`: decrements `Trip.available_seats` for a new
  confirmed booking without allowing it below zero.
- `trg_after_booking_cancel` and `trg_after_booking_delete`: restore one seat
  for a confirmed booking cancellation or deletion, capped at `Bus.total_seats`.
- `Book_Bus_Ticket(...)`: transactionally finds or creates a passenger by
  email, inserts or updates that passenger's one-to-one profile, reserves the
  seat, and records the completed payment and transaction reference.
- `Cancel_Bus_Ticket(p_booking_id)`: transactionally cancels the booking and
  marks its payment refunded.

The API maps trigger errors with SQLSTATE `45000` to HTTP 400 JSON in the form
`{ "error": "..." }`.

The unified UPI, card, and NetBanking checkout is a **simulation**, not a
payment processor. Seat capacity and the requested seat are checked through
`GET /api/trips/:tripId/validate-seat` before opening the modal; the database
trigger checks again inside the booking transaction. Card data stays in the
browser and is never sent to Express; the bank flow collects no credentials.
Completing the demo creates a confirmed reservation and completed payment.
The QR is a UPI intent preview and may launch an external payment app—do not
scan it with real funds or treat this demo as payment verification.

## Backend configuration and startup

From `backend/`, create `.env` from `.env.example` if it does not already
exist, then set the MySQL password locally:

```powershell
if (-not (Test-Path .env)) { Copy-Item .env.example .env }
notepad .env
npm install
npm start
```

Do not overwrite an existing `.env` that already has working local
credentials. `.env` is local configuration and must not be committed or
shared.

Configuration keys:

| Key | Purpose | Default |
|---|---|---|
| `PORT` | Express listening port | `3000` |
| `DB_HOST` | MySQL host | `localhost` |
| `DB_PORT` | MySQL port | `3306` |
| `DB_USER` | MySQL user | `root` |
| `DB_PASSWORD` | MySQL password | Empty if omitted; set it in `.env` |
| `DB_NAME` | Database used by the pool | `bus_reservation_db` |
| `DB_SSL` | Enable verified TLS for MySQL connections | `false` locally; set `true` for TLS-enabled hosted databases |
| `ADMIN_PASSWORD` | Password for the Admin Analytics login | `admin123` in the local `.env`; replace before deployment |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | MySQL authentication option for local development | `true` in the example; accepted only for loopback hosts |

When startup succeeds, the terminal reports the HTTP URL and a MySQL
connection message. A MySQL connection error is logged explicitly; the HTTP
server can remain available while MySQL is unavailable, but database-backed
requests will not succeed until the connection is fixed.

Open the application at **http://localhost:3000**. Express serves the files in
`frontend/` and the API from the same origin. The frontend derives its API
origin from the page URL, so using `localhost` versus `127.0.0.1` does not
cause a cross-origin request.

## Vercel deployment

The root `vercel.json` builds `backend/server.js` as a Node.js function,
routes `/api/*` requests to it, and serves the copied assets from `public/`.
The original `frontend/` directory remains the source for local development;
copy its HTML, CSS, and JavaScript files into `public/` whenever the frontend
changes.

Import `Kavin-0-5/yaatra-bus-reservation` into Vercel with the repository root
as the project root. Add these environment variables in the Vercel project
settings:

- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME=bus_reservation_db`
- `DB_SSL=true` when the hosted MySQL provider requires TLS
- `ADMIN_PASSWORD` set to a strong, unique value

The database must be reachable from Vercel's serverless runtime and accept its
network connections. Do not enable `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` for a
remote database. Vercel sets `VERCEL` for deployed functions; the backend
exports its Express app in that environment and continues to call `app.listen`
when started locally.

## API reference

Successful list endpoints return JSON arrays of row objects. The protected
Admin Analytics query endpoint returns `{ "rows": [...], "sql": "..." }`;
query SQL is delivered only after an authenticated query request.
`GET /api/trips` and `GET /api/passengers` use the schema names and selected
columns below; SQL aliases such as `passenger_name` are part of the JSON
contract.

| Method and path | Request | Response |
|---|---|---|
| `GET /api/trips?source=...&destination=...` | Optional city filters; either can be used alone | Rows with `trip_id`, departure/arrival, `fare`, `available_seats`, bus details, route details, and driver name/phone |
| `GET /api/passengers` | None | Passenger details and the joined profile fields; identity proof values are masked |
| `GET /api/bookings` | None | Booking, passenger, trip, bus, route, and payment details; includes `passenger_name`, `payment_amount`, `payment_status`, and `transaction_reference` |
| `DELETE /api/bookings/:bookingId` | Positive integer booking ID in the path | Deletes the payment and booking in one transaction; the delete trigger restores a seat for a confirmed booking |
| `GET /api/trips/:tripId/validate-seat?seat=...` | Positive trip ID and a seat value | Seat status and capacity fields, including `remaining_capacity`, `seat_available`, and `available` |
| `GET /api/upi/qr/:tripId` | Positive trip ID in the path | Demo QR data `{ "uri": "...", "amount": "...", "svg": "..." }`, with amount read from `Trip.fare` |
| `POST /api/book` | JSON: passenger `full_name`, `email`, `phone`, `gender`, `age`, `id_proof_type`, `id_proof_number`, `preferred_seat_type`; plus `trip_id`, `seat_number`, `payment_mode` | HTTP 201 with a server-generated `transaction_reference`; procedure creates/matches the passenger, profile, booking, and payment atomically; SQLSTATE `45000` errors return HTTP 400 |
| `POST /api/cancel/:bookingId` | Positive integer booking ID in the path | `{ "message": "Bus ticket cancelled and payment refunded" }` |
| `POST /api/admin/login` | JSON `{ "password": "..." }` | Short-lived bearer token on success; incorrect passwords return HTTP 401 |
| `POST /api/admin/queries/:id` | Admin bearer token; ID `1` through `8`; optional JSON `source` and `destination` for query 1 | `{ "rows": [...], "sql": "..." }`; requires Admin Analytics login |
| `POST /api/admin/logout` | Admin bearer token | Invalidates the current in-memory session |

Allowed `payment_mode` values are `UPI`, `Card`, and `Net Banking`. The frontend obtains buses and drivers from the trip rows; there
are no separate `/api/buses` or `/api/drivers` endpoints.

The booking form and `POST /api/book` validate names, 10-digit Indian phone
numbers, email, age, proof-number formats, and seat codes. Fully booked trips
are marked unavailable, and booking, cancellation, or deletion refreshes trip
availability and the summary counters.

### Query Explorer IDs

| ID | Query |
|---:|---|
| 1 | Available trips between cities (defaults to Tumakuru → Bengaluru) |
| 2 | Passengers with more than three confirmed tickets |
| 3 | Most popular route(s) by confirmed bookings |
| 4 | Bus(es) with the highest occupancy across scheduled trips |
| 5 | Passengers and trip details for cancelled tickets |
| 6 | Completed-payment revenue by bus |
| 7 | Most frequently booked route(s) and completed-payment revenue |
| 8 | Passenger, booking, trip, bus, route, and payment details |

The query SQL is maintained in `database/04_queries.sql`; the equivalent
parameterized query definitions used by the API are in `backend/server.js`.
The browser bundle contains no query SQL; the selected SQL is returned only
after a protected Admin Analytics query request succeeds. All eight queries
are available only after Admin Analytics authentication.
The bearer token is held in browser memory, expires after 30 minutes of
inactivity, and is invalidated on logout or server restart. Login attempts are
limited to five per IP within a 15-minute window.

`ADMIN_PASSWORD=admin123` is the requested local demo setting, not a suitable
production secret. Replace it with a strong, unique secret before any
deployment and do not commit `.env`.

## DBMS viva: live demo walkthrough

Use a fresh database setup for the predictable seed-data results below. After
the app has been used, bookings, statuses, and available-seat counts change;
the live rows are not expected to remain identical to the seed script.

1. **Show the schema.** In Workbench, run `SHOW TABLES;`, then describe
   `Passenger_Profile`, `Trip`, `Booking`, and `Payment`. Point out the
   foreign keys, one-to-one unique keys, `CHECK` constraints, and generated
   `active_seat_number`.
2. **Show the database logic.** Run `SHOW TRIGGERS;` and
   `SHOW PROCEDURE STATUS WHERE Db = 'bus_reservation_db';`. Explain that
   availability is maintained by booking/cancellation triggers and that the
   procedures wrap related booking/payment changes in transactions.
3. **Start the app.** In the backend terminal, run `npm start`, then open
   `http://localhost:3000`. The Passenger list and My bookings should start
   empty; four fleet trips are available.
4. **Select a trip.** Search `Tumakuru` to `Bengaluru`, click the trip card or
   **Select Trip**, and show the trip, remaining seat count, operator, driver,
   schedule, and fare in the booking panel.
5. **Enter passenger and seat details.** Complete the required registration
   fields, choose a seat, and select UPI, Credit / Debit Card, or NetBanking.
   The frontend calls `GET /api/trips/:tripId/validate-seat` before it opens
   the gateway.
6. **Demonstrate a payment simulation.** Inspect the dynamic UPI QR, card
   validation, or bank selection and simulated authorization. Do not enter real
   card details, use real funds, or scan the demo QR with a real payment app.
   Cancel to demonstrate that no passenger, booking, or payment rows are
   written.
7. **Complete a demo payment.** Complete the payment to call `POST /api/book`
   and `Book_Bus_Ticket`. The procedure creates or matches the passenger and
   profile, confirms the booking, decrements trip capacity, and records the
   completed payment in one transaction. Verify that My bookings and the
   Passenger list update without a page reload.
8. **Show trigger rejection.** Attempt to reserve the same trip and seat again.
   The database rejects the duplicate with SQLSTATE `45000`; the API returns
   HTTP 400 and no second booking is created. If available, use another seat
   until capacity is reached to demonstrate the sold-out guard.
9. **Cancel and verify.** Cancel the ticket from My bookings. The procedure
   marks it cancelled, the trigger restores a seat, and the payment becomes
   refunded. Verify in Workbench:

   ```sql
   SELECT trip_id, available_seats FROM Trip WHERE trip_id = 1;
   SELECT booking_id, booking_status FROM Booking ORDER BY booking_id DESC LIMIT 3;
   SELECT booking_id, payment_status FROM Payment ORDER BY payment_id DESC LIMIT 3;
   ```

10. **Unlock Admin Analytics.** Open the locked tab, enter the local
    `ADMIN_PASSWORD`, and show that an incorrect password is denied. A correct
    login unlocks the eight queries for a short-lived session.
11. **Run report queries.** Execute IDs 1–8 and explain that results are
    generated from live JSON rows. Log out to lock the analytics again.

`GET /api/passengers` masks identity-proof numbers, but passenger and booking
endpoints still expose contact details for this local demo UI. Restrict or
authenticate those endpoints and deploy behind HTTPS before using real
passenger data.
