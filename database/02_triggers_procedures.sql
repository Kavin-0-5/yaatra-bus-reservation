USE bus_reservation_db;

DROP TRIGGER IF EXISTS trg_before_booking_check;
DROP TRIGGER IF EXISTS trg_after_booking_insert;
DROP TRIGGER IF EXISTS trg_after_booking_cancel;
DROP TRIGGER IF EXISTS trg_after_booking_delete;
DROP PROCEDURE IF EXISTS Book_Bus_Ticket;
DROP PROCEDURE IF EXISTS Cancel_Bus_Ticket;

DELIMITER //

CREATE TRIGGER trg_before_booking_check
BEFORE INSERT ON Booking
FOR EACH ROW
BEGIN
    DECLARE v_available_seats SMALLINT UNSIGNED DEFAULT NULL;
    DECLARE v_total_seats SMALLINT UNSIGNED DEFAULT NULL;
    DECLARE v_confirmed_bookings INT UNSIGNED DEFAULT 0;
    DECLARE v_matching_seats INT UNSIGNED DEFAULT 0;

    SELECT trip.available_seats, bus.total_seats
    INTO v_available_seats, v_total_seats
    FROM Trip AS trip
    JOIN Bus AS bus ON bus.bus_id = trip.bus_id
    WHERE trip.trip_id = NEW.trip_id
    FOR UPDATE;

    IF v_total_seats IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Trip does not exist';
    END IF;

    SELECT COUNT(*)
    INTO v_confirmed_bookings
    FROM Booking
    WHERE trip_id = NEW.trip_id
      AND booking_status = 'Confirmed';

    IF v_available_seats <= 0
       OR v_confirmed_bookings >= v_total_seats THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'No seats are available';
    END IF;

    SELECT COUNT(*)
    INTO v_matching_seats
    FROM Booking
    WHERE trip_id = NEW.trip_id
      AND seat_number = NEW.seat_number
      AND booking_status = 'Confirmed';

    IF v_matching_seats > 0 THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Seat is already booked on this trip';
    END IF;
END//

CREATE TRIGGER trg_after_booking_insert
AFTER INSERT ON Booking
FOR EACH ROW
BEGIN
    IF NEW.booking_status = 'Confirmed' THEN
        UPDATE Trip
        SET available_seats = GREATEST(0, available_seats - 1)
        WHERE trip_id = NEW.trip_id;
    END IF;
END//

CREATE TRIGGER trg_after_booking_cancel
AFTER UPDATE ON Booking
FOR EACH ROW
BEGIN
    IF OLD.booking_status = 'Confirmed'
       AND NEW.booking_status = 'Cancelled' THEN
        UPDATE Trip AS trip
        JOIN Bus AS bus ON bus.bus_id = trip.bus_id
        SET trip.available_seats = GREATEST(
            0,
            LEAST(bus.total_seats, trip.available_seats + 1)
        )
        WHERE trip.trip_id = NEW.trip_id;
    END IF;
END//

CREATE TRIGGER trg_after_booking_delete
AFTER DELETE ON Booking
FOR EACH ROW
BEGIN
    IF OLD.booking_status = 'Confirmed' THEN
        UPDATE Trip AS trip
        JOIN Bus AS bus ON bus.bus_id = trip.bus_id
        SET trip.available_seats = GREATEST(
            0,
            LEAST(bus.total_seats, trip.available_seats + 1)
        )
        WHERE trip.trip_id = OLD.trip_id;
    END IF;
END//

CREATE PROCEDURE Book_Bus_Ticket(
    IN p_full_name VARCHAR(120),
    IN p_email VARCHAR(254),
    IN p_phone VARCHAR(20),
    IN p_gender VARCHAR(30),
    IN p_age TINYINT UNSIGNED,
    IN p_id_proof_type VARCHAR(30),
    IN p_id_proof_number VARCHAR(40),
    IN p_preferred_seat_type VARCHAR(20),
    IN p_trip_id INT UNSIGNED,
    IN p_seat_number VARCHAR(10),
    IN p_payment_mode VARCHAR(30),
    IN p_transaction_reference VARCHAR(40)
)
BEGIN
    DECLARE v_passenger_id INT UNSIGNED;
    DECLARE v_booking_id INT UNSIGNED;
    DECLARE v_fare DECIMAL(10,2) DEFAULT NULL;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    SELECT fare
    INTO v_fare
    FROM Trip
    WHERE trip_id = p_trip_id
    FOR UPDATE;

    IF v_fare IS NULL THEN
        SIGNAL SQLSTATE '45000'
            SET MESSAGE_TEXT = 'Trip does not exist';
    END IF;

    INSERT INTO Passenger (full_name, email, phone, gender, age)
    VALUES (p_full_name, LOWER(TRIM(p_email)), p_phone, p_gender, p_age)
    ON DUPLICATE KEY UPDATE
        passenger_id = LAST_INSERT_ID(passenger_id),
        full_name = VALUES(full_name),
        phone = VALUES(phone),
        gender = VALUES(gender),
        age = VALUES(age);

    SET v_passenger_id = LAST_INSERT_ID();

    INSERT INTO Passenger_Profile (
        passenger_id,
        id_proof_type,
        id_proof_number,
        emergency_contact,
        preferred_seat_type
    )
    VALUES (
        v_passenger_id,
        p_id_proof_type,
        p_id_proof_number,
        NULL,
        p_preferred_seat_type
    )
    ON DUPLICATE KEY UPDATE
        id_proof_type = VALUES(id_proof_type),
        id_proof_number = VALUES(id_proof_number),
        preferred_seat_type = VALUES(preferred_seat_type);

    INSERT INTO Booking (
        passenger_id,
        trip_id,
        seat_number,
        booking_date,
        booking_status
    )
    VALUES (
        v_passenger_id,
        p_trip_id,
        UPPER(TRIM(p_seat_number)),
        CURRENT_TIMESTAMP,
        'Confirmed'
    );

    SET v_booking_id = LAST_INSERT_ID();

    INSERT INTO Payment (
        booking_id,
        amount,
        payment_mode,
        transaction_reference,
        payment_status,
        paid_at
    )
    VALUES (
        v_booking_id,
        v_fare,
        p_payment_mode,
        p_transaction_reference,
        'Completed',
        CURRENT_TIMESTAMP
    );

    COMMIT;
END//

CREATE PROCEDURE Cancel_Bus_Ticket(
    IN p_booking_id INT UNSIGNED
)
BEGIN
    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        RESIGNAL;
    END;

    START TRANSACTION;

    UPDATE Booking
    SET booking_status = 'Cancelled'
    WHERE booking_id = p_booking_id
      AND booking_status = 'Confirmed';

    UPDATE Payment
    SET payment_status = 'Refunded'
    WHERE booking_id = p_booking_id
      AND payment_status = 'Completed';

    COMMIT;
END//

DELIMITER ;
