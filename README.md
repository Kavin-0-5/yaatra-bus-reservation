# Yaatra Bus Ticket Reservation System

A local bus reservation demo built with MySQL 8, Node.js/Express, and a
vanilla HTML/CSS/JavaScript frontend. It can also use TiDB Cloud with its
MySQL-compatible connection protocol. The database is named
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
  public/
    index.html
    styles.css
    app.js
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

For a fresh local MySQL database, run the schema and seed scripts using MySQL
Workbench or a MySQL client connected as a user allowed to create databases
and tables:

1. `database/01_schema.sql`
2. `database/03_seed_data.sql`
3. `database/04_queries.sql` (optional; this is the query reference and
   demonstration script)

Do not run `database/02_triggers_procedures.sql` with the current API. TiDB
Cloud does not support stored procedures or triggers, and the API now performs
booking, cancellation, deletion, and seat-count changes in transactions.
Installing those triggers in MySQL would apply the seat-count changes twice.
The file is retained as a legacy MySQL reference.
If an existing MySQL database already has those triggers, drop
`trg_before_booking_check`, `trg_after_booking_insert`,
`trg_after_booking_cancel`, and `trg_after_booking_delete` before using the
current API.

**Warning:** `01_schema.sql` starts with `DROP DATABASE IF EXISTS
bus_reservation_db`. Running it deletes and recreates the database, including
any bookings made during a demo. Back up any data you need first.

For example, from **Command Prompt (`cmd.exe`)** at the project root:

```bat
mysql -u root -p < database\01_schema.sql
mysql -u root -p < database\03_seed_data.sql
```

The client prompts for the MySQL password; do not put it in a command or this
README. In MySQL Workbench, open and execute the schema and seed scripts in
that order.

The development seed clears all eight tables, then populates **only 4 buses,
4 drivers, 4 routes, and 4 future trips**. `Passenger`, `Passenger_Profile`,
`Booking`, and `Payment` are left empty. Trips start with
`available_seats = Bus.total_seats`. Rerunning the seed resets all demo
bookings and passengers, so never run it against data that must be retained.

Check the setup in MySQL or TiDB:

```sql
USE bus_reservation_db;
SHOW TABLES;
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

### Booking transactions

The API does not depend on stored procedures or triggers. Booking creation
locks the trip, checks seat availability, creates or updates the passenger
profile, inserts the booking and payment, and decrements `Trip.available_seats`
in one transaction. Cancellation marks the booking and payment as cancelled
and refunded, then restores a seat; deletion removes the payment and booking
and restores the seat when the booking was confirmed. These operations are
implemented in `backend/server.js` for TiDB Cloud compatibility.

The unified UPI, card, and NetBanking checkout is a **simulation**, not a
payment processor. Seat capacity and the requested seat are checked through
`GET /api/trips/:tripId/validate-seat` before opening the modal; the booking
transaction checks again before inserting. Card data stays in the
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
| `DB_HOST` | MySQL or TiDB Cloud host | `localhost` in `.env.example` |
| `DB_PORT` | MySQL-compatible port | `3306` in `.env.example` |
| `DB_USER` | Database user | `root` in `.env.example` |
| `DB_PASSWORD` | Database password | Set it in `.env` |
| `DB_NAME` | Database used by the pool | `bus_reservation_db` in `.env.example` |
| `DB_SSL` | Enable verified TLS for MySQL connections | `false` locally; set `true` for TLS-enabled hosted databases |
| `ADMIN_PASSWORD` | Password for the Admin Analytics login | `admin123` in the local `.env`; replace before deployment |
| `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` | MySQL authentication option for local development | `true` in the example; accepted only for loopback hosts |

When startup succeeds, the terminal reports the HTTP URL and a database
connection message. A database connection error is logged explicitly; the
HTTP server can remain available while the database is unavailable, but
database-backed requests will not succeed until the connection is fixed.

Open the application at **http://localhost:3000**. Express serves the files in
`backend/public/` and the API from the same origin. The frontend derives its
API origin from the page URL, so using `localhost` versus `127.0.0.1` does not
cause a cross-origin request.

## Vercel deployment

In Vercel, set the project root directory to `backend`. The
`backend/vercel.json` routes `/api/*` to `server.js` and serves static files
from `backend/public/`. The original `frontend/` directory remains the source
for local development; copy its HTML, CSS, JavaScript, and assets into
`backend/public/` whenever the frontend changes. A root-level `vercel.json`
is also retained for deployments that use the repository root as the project
root.

Import `Kavin-0-5/yaatra-bus-reservation` into Vercel and set the project root
directory to `backend`. Add these environment variables in the Vercel project
settings:

- `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, and `DB_NAME=bus_reservation_db`
- `DB_SSL=true` when the hosted MySQL provider requires TLS
- `ADMIN_PASSWORD` set to a strong, unique value

The TiDB Cloud database must be reachable from Vercel's serverless runtime.
Set `DB_SSL=true` and do not enable `DB_ALLOW_PUBLIC_KEY_RETRIEVAL` for the
remote database. Vercel sets `VERCEL` for deployed functions; the backend
exports its Express app there and only calls `app.listen` when started locally.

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
| `DELETE /api/bookings/:bookingId` | Positive integer booking ID in the path | Deletes the payment and booking in one transaction; restores a seat for a confirmed booking |
| `GET /api/trips/:tripId/validate-seat?seat=...` | Positive trip ID and a seat value | Seat status and capacity fields, including `remaining_capacity`, `seat_available`, and `available` |
| `GET /api/upi/qr/:tripId` | Positive trip ID in the path | Demo QR data `{ "uri": "...", "amount": "...", "svg": "..." }`, with amount read from `Trip.fare` |
| `POST /api/book` | JSON: passenger `full_name`, `email`, `phone`, `gender`, `age`, `id_proof_type`, `id_proof_number`, `preferred_seat_type`; plus `trip_id`, `seat_number`, `payment_mode` | HTTP 201 with a server-generated `transaction_reference`; creates/matches the passenger, profile, booking, payment, and trip seat update atomically |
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
2. **Show the database logic.** Explain that the Express API uses parameterized
   SQL in transactions to maintain booking/payment records and trip seat
   availability; TiDB Cloud does not need stored procedures or triggers.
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
7. **Complete a demo payment.** Complete the payment to call `POST /api/book`.
   The API creates or matches the passenger and profile, confirms the booking,
   decrements trip capacity, and records the completed payment in one
   transaction. Verify that My bookings and the Passenger list update without
   a page reload.
8. **Show duplicate-seat rejection.** Attempt to reserve the same trip and
   seat again. The API returns HTTP 400 and no second booking is created. If
   available, use another seat until capacity is reached to demonstrate the
   sold-out guard.
9. **Cancel and verify.** Cancel the ticket from My bookings. The API marks it
   cancelled, restores one seat, and marks the payment refunded. Verify in
   Workbench:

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
