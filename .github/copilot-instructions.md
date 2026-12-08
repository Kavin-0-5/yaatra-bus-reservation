# Project: Bus Ticket Reservation System — RedBus / KSRTC (S5CCSI01 ABL-2)

## Tech Stack
- Database: MySQL 8.0+ (`bus_reservation_db`)
- Backend: Node.js + Express (`mysql2/promise`, `dotenv`, `cors`)
- Frontend: HTML5, CSS3, Vanilla JavaScript (Fetch API)

## Strict Database Schema (8 Tables)
1. `Passenger(passenger_id PK, full_name, email, phone, gender, age)`
2. `Passenger_Profile(profile_id PK, passenger_id FK UNIQUE, id_proof_type, id_proof_number, emergency_contact, preferred_seat_type)`
3. `Bus(bus_id PK, bus_number UNIQUE, operator_name, bus_type, total_seats)`
4. `Driver(driver_id PK, driver_name, license_number UNIQUE, phone, experience_years)`
5. `Route(route_id PK, source_city, destination_city, distance_km, estimated_duration)`
6. `Trip(trip_id PK, bus_id FK, route_id FK, driver_id FK, departure_time, arrival_time, fare, available_seats)`
7. `Booking(booking_id PK, passenger_id FK, trip_id FK, seat_number, booking_date, booking_status)`
8. `Payment(payment_id PK, booking_id FK UNIQUE, amount, payment_mode, payment_status, paid_at)`

## Cardinalities
- `Passenger` (1) – `Passenger_Profile` (1)
- `Bus` (1) – `Trip` (N)
- `Route` (1) – `Trip` (N)
- `Driver` (1) – `Trip` (N)
- `Passenger` (M) – `Trip` (N) resolved via `Booking`
- `Booking` (1) – `Payment` (1)

## Rules
- Use parameterized queries (`?`) in Express.
- Return MySQL `SIGNAL SQLSTATE '45000'` trigger errors as HTTP 400 `{ error: err.message }`.
- Use `DELIMITER //` in SQL trigger and procedure files.