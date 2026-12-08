USE bus_reservation_db;

SET FOREIGN_KEY_CHECKS = 0;
TRUNCATE TABLE Payment;
TRUNCATE TABLE Booking;
TRUNCATE TABLE Passenger_Profile;
TRUNCATE TABLE Passenger;
TRUNCATE TABLE Trip;
TRUNCATE TABLE Route;
TRUNCATE TABLE Driver;
TRUNCATE TABLE Bus;
SET FOREIGN_KEY_CHECKS = 1;

INSERT INTO Bus (bus_id, bus_number, operator_name, bus_type, total_seats) VALUES
(1, 'KA-06-F-1042', 'KSRTC Airavat Club Class', 'Volvo AC Seater', 40),
(2, 'KA-01-F-8891', 'KSRTC Rajahamsa Executive', 'Non-AC Seater', 36),
(3, 'KA-09-F-4410', 'VRL Travels (RedBus Partner)', 'AC Sleeper', 44),
(4, 'KA-19-AB-7721', 'SRS Travels (RedBus Partner)', 'AC Seater/Sleeper', 30);

INSERT INTO Driver (driver_id, driver_name, license_number, phone, experience_years) VALUES
(1, 'Manjunath Swamy', 'KA06-DEMO-DL-001', '9920001001', 14),
(2, 'Basavaraj Naik', 'KA01-DEMO-DL-002', '9920001002', 11),
(3, 'Suresh Kumar', 'KA09-DEMO-DL-003', '9920001003', 16),
(4, 'Ramesh Bhat', 'KA19-DEMO-DL-004', '9920001004', 9);

INSERT INTO Route (route_id, source_city, destination_city, distance_km, estimated_duration) VALUES
(1, 'Tumakuru', 'Bengaluru', 70.00, '01:30:00'),
(2, 'Bengaluru', 'Mysuru', 145.00, '03:00:00'),
(3, 'Tumakuru', 'Shivamogga', 210.00, '04:15:00'),
(4, 'Bengaluru', 'Mangaluru', 352.00, '07:30:00');

INSERT INTO Trip
    (trip_id, bus_id, route_id, driver_id, departure_time, arrival_time, fare, available_seats)
VALUES
(1, 1, 1, 1, '2026-12-10 07:30:00', '2026-12-10 09:00:00', 220.00, 40),
(2, 2, 2, 2, '2026-12-11 17:00:00', '2026-12-11 20:00:00', 350.00, 36),
(3, 3, 3, 3, '2026-12-12 06:30:00', '2026-12-12 10:45:00', 520.00, 44),
(4, 4, 4, 4, '2026-12-13 21:30:00', '2026-12-14 05:00:00', 950.00, 30);
