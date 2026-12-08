DROP DATABASE IF EXISTS bus_reservation_db;
CREATE DATABASE bus_reservation_db
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_0900_ai_ci;
USE bus_reservation_db;

CREATE TABLE Passenger (
    passenger_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(254) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    gender VARCHAR(30) NOT NULL,
    age TINYINT UNSIGNED NOT NULL,
    PRIMARY KEY (passenger_id),
    CONSTRAINT uq_passenger_email UNIQUE (email),
    CONSTRAINT chk_passenger_full_name CHECK (CHAR_LENGTH(TRIM(full_name)) > 0),
    CONSTRAINT chk_passenger_phone CHECK (CHAR_LENGTH(TRIM(phone)) >= 10),
    CONSTRAINT chk_passenger_gender CHECK (
        gender IN ('Female', 'Male', 'Other', 'Prefer not to say')
    ),
    CONSTRAINT chk_passenger_age CHECK (age BETWEEN 1 AND 120)
) ENGINE=InnoDB;

CREATE TABLE Passenger_Profile (
    profile_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    passenger_id INT UNSIGNED NOT NULL,
    id_proof_type VARCHAR(30) NOT NULL,
    id_proof_number VARCHAR(40) NOT NULL,
    emergency_contact VARCHAR(20) NULL,
    preferred_seat_type VARCHAR(20) NOT NULL,
    PRIMARY KEY (profile_id),
    CONSTRAINT uq_passenger_profile_passenger UNIQUE (passenger_id),
    CONSTRAINT chk_profile_id_proof_type CHECK (
        id_proof_type IN ('Aadhaar', 'PAN', 'Driving License', 'Voter ID')
    ),
    CONSTRAINT chk_profile_id_proof_number CHECK (
        CHAR_LENGTH(TRIM(id_proof_number)) > 0
    ),
    CONSTRAINT chk_profile_emergency_contact CHECK (
        emergency_contact IS NULL
        OR CHAR_LENGTH(TRIM(emergency_contact)) >= 10
    ),
    CONSTRAINT chk_profile_preferred_seat_type CHECK (
        preferred_seat_type IN ('Window', 'Aisle', 'Sleeper')
    ),
    CONSTRAINT fk_profile_passenger FOREIGN KEY (passenger_id)
        REFERENCES Passenger (passenger_id)
) ENGINE=InnoDB;

CREATE TABLE Bus (
    bus_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    bus_number VARCHAR(20) NOT NULL,
    operator_name VARCHAR(100) NOT NULL,
    bus_type VARCHAR(60) NOT NULL,
    total_seats SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (bus_id),
    CONSTRAINT uq_bus_number UNIQUE (bus_number),
    CONSTRAINT chk_bus_number CHECK (CHAR_LENGTH(TRIM(bus_number)) > 0),
    CONSTRAINT chk_bus_operator CHECK (CHAR_LENGTH(TRIM(operator_name)) > 0),
    CONSTRAINT chk_bus_type CHECK (CHAR_LENGTH(TRIM(bus_type)) > 0),
    CONSTRAINT chk_bus_total_seats CHECK (total_seats BETWEEN 1 AND 100)
) ENGINE=InnoDB;

CREATE TABLE Driver (
    driver_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    driver_name VARCHAR(120) NOT NULL,
    license_number VARCHAR(30) NOT NULL,
    phone VARCHAR(20) NOT NULL,
    experience_years TINYINT UNSIGNED NOT NULL,
    PRIMARY KEY (driver_id),
    CONSTRAINT uq_driver_license_number UNIQUE (license_number),
    CONSTRAINT chk_driver_name CHECK (CHAR_LENGTH(TRIM(driver_name)) > 0),
    CONSTRAINT chk_driver_license_number CHECK (
        CHAR_LENGTH(TRIM(license_number)) > 0
    ),
    CONSTRAINT chk_driver_phone CHECK (CHAR_LENGTH(TRIM(phone)) >= 10),
    CONSTRAINT chk_driver_experience CHECK (experience_years <= 60)
) ENGINE=InnoDB;

CREATE TABLE Route (
    route_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    source_city VARCHAR(100) NOT NULL,
    destination_city VARCHAR(100) NOT NULL,
    distance_km DECIMAL(7,2) NOT NULL,
    estimated_duration TIME NOT NULL,
    PRIMARY KEY (route_id),
    CONSTRAINT uq_route_direction UNIQUE (source_city, destination_city),
    CONSTRAINT chk_route_cities CHECK (
        CHAR_LENGTH(TRIM(source_city)) > 0
        AND CHAR_LENGTH(TRIM(destination_city)) > 0
        AND LOWER(TRIM(source_city)) <> LOWER(TRIM(destination_city))
    ),
    CONSTRAINT chk_route_distance CHECK (distance_km > 0),
    CONSTRAINT chk_route_duration CHECK (estimated_duration > '00:00:00')
) ENGINE=InnoDB;

CREATE TABLE Trip (
    trip_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    bus_id INT UNSIGNED NOT NULL,
    route_id INT UNSIGNED NOT NULL,
    driver_id INT UNSIGNED NOT NULL,
    departure_time DATETIME NOT NULL,
    arrival_time DATETIME NOT NULL,
    fare DECIMAL(10,2) NOT NULL,
    available_seats SMALLINT UNSIGNED NOT NULL,
    PRIMARY KEY (trip_id),
    CONSTRAINT chk_trip_times CHECK (arrival_time > departure_time),
    CONSTRAINT chk_trip_fare CHECK (fare > 0),
    CONSTRAINT chk_trip_available_seats CHECK (available_seats <= 100),
    CONSTRAINT fk_trip_bus FOREIGN KEY (bus_id)
        REFERENCES Bus (bus_id),
    CONSTRAINT fk_trip_route FOREIGN KEY (route_id)
        REFERENCES Route (route_id),
    CONSTRAINT fk_trip_driver FOREIGN KEY (driver_id)
        REFERENCES Driver (driver_id)
) ENGINE=InnoDB;

CREATE TABLE Booking (
    booking_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    passenger_id INT UNSIGNED NOT NULL,
    trip_id INT UNSIGNED NOT NULL,
    seat_number VARCHAR(10) NOT NULL,
    booking_date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    booking_status VARCHAR(20) NOT NULL DEFAULT 'Confirmed',
    -- NULL for cancelled rows lets the unique index apply only to active seats.
    active_seat_number VARCHAR(10)
        GENERATED ALWAYS AS (
            CASE
                WHEN booking_status = 'Confirmed' THEN seat_number
                ELSE NULL
            END
        ) STORED,
    PRIMARY KEY (booking_id),
    CONSTRAINT uq_booking_active_seat UNIQUE (trip_id, active_seat_number),
    INDEX idx_booking_trip_status (trip_id, booking_status),
    CONSTRAINT chk_booking_seat_number CHECK (
        CHAR_LENGTH(TRIM(seat_number)) > 0
    ),
    CONSTRAINT chk_booking_status CHECK (
        booking_status IN ('Confirmed', 'Cancelled')
    ),
    CONSTRAINT fk_booking_passenger FOREIGN KEY (passenger_id)
        REFERENCES Passenger (passenger_id),
    CONSTRAINT fk_booking_trip FOREIGN KEY (trip_id)
        REFERENCES Trip (trip_id)
) ENGINE=InnoDB;

CREATE TABLE Payment (
    payment_id INT UNSIGNED NOT NULL AUTO_INCREMENT,
    booking_id INT UNSIGNED NOT NULL,
    amount DECIMAL(10,2) NOT NULL,
    payment_mode VARCHAR(30) NOT NULL,
    transaction_reference VARCHAR(40) NOT NULL,
    payment_status VARCHAR(20) NOT NULL DEFAULT 'Completed',
    paid_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (payment_id),
    CONSTRAINT uq_payment_booking UNIQUE (booking_id),
    CONSTRAINT uq_payment_transaction_reference UNIQUE (transaction_reference),
    CONSTRAINT chk_payment_transaction_reference CHECK (
        CHAR_LENGTH(TRIM(transaction_reference)) > 0
    ),
    CONSTRAINT chk_payment_amount CHECK (amount > 0),
    CONSTRAINT chk_payment_mode CHECK (
        payment_mode IN ('UPI', 'Card', 'Net Banking')
    ),
    CONSTRAINT chk_payment_status CHECK (
        payment_status IN ('Pending', 'Completed', 'Failed', 'Refunded')
    ),
    CONSTRAINT fk_payment_booking_cascade FOREIGN KEY (booking_id)
        REFERENCES Booking (booking_id) ON DELETE CASCADE
) ENGINE=InnoDB;
