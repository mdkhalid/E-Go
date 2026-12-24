-- CreateEnum
CREATE TYPE "UserRole" AS ENUM ('RIDER', 'DRIVER', 'ADMIN');

-- CreateEnum
CREATE TYPE "UserStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'DISABLED');

-- CreateEnum
CREATE TYPE "VehicleType" AS ENUM ('E_RICKSHAW', 'AUTO', 'BIKE');

-- CreateEnum
CREATE TYPE "KycStatus" AS ENUM ('NOT_SUBMITTED', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "PlaceLabel" AS ENUM ('HOME', 'WORK', 'STAND', 'CUSTOM');

-- CreateEnum
CREATE TYPE "BookingStatus" AS ENUM ('REQUESTED', 'NEGOTIATING', 'CONFIRMED', 'DRIVER_ARRIVED', 'IN_PROGRESS', 'COMPLETED', 'PAID', 'RATED', 'CANCELLED_BY_RIDER', 'CANCELLED_BY_DRIVER', 'EXPIRED');

-- CreateEnum
CREATE TYPE "BookingSource" AS ENUM ('DIRECT', 'BROADCAST');

-- CreateEnum
CREATE TYPE "NegotiationStatus" AS ENUM ('OPEN', 'ACCEPTED', 'REJECTED', 'EXPIRED');

-- CreateEnum
CREATE TYPE "NegotiationActor" AS ENUM ('RIDER', 'DRIVER');

-- CreateEnum
CREATE TYPE "NegotiationMessageKind" AS ENUM ('QUOTE', 'COUNTER', 'ACCEPT', 'REJECT', 'EXPIRE');

-- CreateEnum
CREATE TYPE "ChatKind" AS ENUM ('TEXT', 'PRESET', 'SYSTEM');

-- CreateEnum
CREATE TYPE "CallStatus" AS ENUM ('LEASED', 'ACTIVE', 'ENDED', 'FAILED', 'RELEASED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('UPI', 'CASH', 'WALLET');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'COMPLETED', 'DECLARED_CASH', 'FAILED', 'REFUNDED');

-- CreateEnum
CREATE TYPE "LedgerEntryType" AS ENUM ('TRIP_CREDIT', 'COMMISSION', 'FEE', 'PAYOUT', 'ADJUSTMENT');

-- CreateEnum
CREATE TYPE "RatingRole" AS ENUM ('RIDER', 'DRIVER');

-- CreateEnum
CREATE TYPE "ConfidenceLevel" AS ENUM ('NONE', 'LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "PlaceClusterKind" AS ENUM ('STAND', 'POI');

-- CreateTable
CREATE TABLE "cities" (
    "id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cities_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "phone" TEXT NOT NULL,
    "role" "UserRole" NOT NULL,
    "status" "UserStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rider_profiles" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT,
    "trust_score" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "trips_count" INTEGER NOT NULL DEFAULT 0,
    "cancel_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rider_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rider_places" (
    "id" UUID NOT NULL,
    "rider_id" UUID NOT NULL,
    "label" "PlaceLabel" NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "address_label" TEXT NOT NULL,
    "landmark" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "rider_places_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "drivers" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "city_id" UUID NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "kyc_status" "KycStatus" NOT NULL DEFAULT 'NOT_SUBMITTED',
    "approval_status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "is_online" BOOLEAN NOT NULL DEFAULT false,
    "rating_avg" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "trust_score" DOUBLE PRECISION NOT NULL DEFAULT 5,
    "payout_account_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "drivers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicles" (
    "id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "reg_no" TEXT NOT NULL,
    "type" "VehicleType" NOT NULL,
    "model" TEXT,
    "permit_no" TEXT,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "rate_cards" (
    "id" UUID NOT NULL,
    "city_id" UUID NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "base_fare_paise" BIGINT NOT NULL,
    "per_km_paise" BIGINT NOT NULL,
    "min_fare_paise" BIGINT NOT NULL,
    "band_low_pct" DECIMAL(5,4) NOT NULL,
    "band_high_pct" DECIMAL(5,4) NOT NULL,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "version" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "rate_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "city_payment_configs" (
    "id" UUID NOT NULL,
    "city_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "rider_fee_slabs" JSONB NOT NULL,
    "commission_pct" DECIMAL(5,4) NOT NULL,
    "loyalty_tiers" JSONB,
    "effective_from" TIMESTAMP(3) NOT NULL,
    "effective_to" TIMESTAMP(3),
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "city_payment_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bookings" (
    "id" UUID NOT NULL,
    "city_id" UUID NOT NULL,
    "rider_id" UUID NOT NULL,
    "driver_id" UUID,
    "vehicle_type" "VehicleType" NOT NULL,
    "pickup_lat" DOUBLE PRECISION NOT NULL,
    "pickup_lng" DOUBLE PRECISION NOT NULL,
    "pickup_label" TEXT NOT NULL,
    "pickup_landmark" TEXT,
    "pickup_note" TEXT,
    "pickup_accuracy_m" DOUBLE PRECISION,
    "dropoff_lat" DOUBLE PRECISION NOT NULL,
    "dropoff_lng" DOUBLE PRECISION NOT NULL,
    "dropoff_label" TEXT NOT NULL,
    "dropoff_landmark" TEXT,
    "dropoff_note" TEXT,
    "booked_distance_m" INTEGER,
    "actual_distance_m" INTEGER,
    "actual_duration_s" INTEGER,
    "status" "BookingStatus" NOT NULL DEFAULT 'REQUESTED',
    "agreed_fare_paise" BIGINT,
    "fare_locked_at" TIMESTAMP(3),
    "sfp_paise" BIGINT,
    "rate_card_version" INTEGER,
    "payment_config_version" INTEGER,
    "source" "BookingSource" NOT NULL DEFAULT 'DIRECT',
    "idempotency_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bookings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "negotiations" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "status" "NegotiationStatus" NOT NULL DEFAULT 'OPEN',
    "round_no" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "current_offer_paise" BIGINT,
    "offered_by" "NegotiationActor",
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "negotiations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "negotiation_messages" (
    "id" UUID NOT NULL,
    "negotiation_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "actor" "NegotiationActor" NOT NULL,
    "kind" "NegotiationMessageKind" NOT NULL,
    "amount_paise" BIGINT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "negotiation_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_messages" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "sender_id" UUID NOT NULL,
    "kind" "ChatKind" NOT NULL DEFAULT 'TEXT',
    "body" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "client_msg_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "call_sessions" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "caller_id" UUID NOT NULL,
    "masked_number" TEXT NOT NULL,
    "provider_call_ref" TEXT,
    "status" "CallStatus" NOT NULL DEFAULT 'LEASED',
    "started_at" TIMESTAMP(3),
    "ended_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "call_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "driver_pings" (
    "id" BIGSERIAL NOT NULL,
    "driver_id" UUID NOT NULL,
    "booking_id" UUID,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "heading" DOUBLE PRECISION,
    "speed" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "recorded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "driver_pings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "gross_paise" BIGINT NOT NULL,
    "fare_component_paise" BIGINT NOT NULL,
    "rider_fee_paise" BIGINT NOT NULL,
    "commission_paise" BIGINT NOT NULL,
    "driver_net_paise" BIGINT NOT NULL,
    "payment_config_version" INTEGER NOT NULL,
    "status" "PaymentStatus" NOT NULL DEFAULT 'PENDING',
    "gateway_ref" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_entries" (
    "id" BIGSERIAL NOT NULL,
    "account" TEXT NOT NULL,
    "booking_id" UUID,
    "driver_id" UUID,
    "debit_paise" BIGINT NOT NULL DEFAULT 0,
    "credit_paise" BIGINT NOT NULL DEFAULT 0,
    "balance_after_paise" BIGINT NOT NULL,
    "type" "LedgerEntryType" NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ratings" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "rater_id" UUID NOT NULL,
    "ratee_id" UUID NOT NULL,
    "role" "RatingRole" NOT NULL,
    "stars" INTEGER NOT NULL,
    "tags" TEXT[],
    "comment" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_assumptions" (
    "id" UUID NOT NULL,
    "city_id" UUID NOT NULL,
    "avg_fare_paise" BIGINT,
    "rider_fee_paise" BIGINT,
    "commission_pct" DECIMAL(5,4),
    "routing_per_trip_paise" BIGINT,
    "call_per_trip_paise" BIGINT,
    "payment_per_trip_paise" BIGINT,
    "infra_per_trip_paise" BIGINT,
    "fixed_costs" JSONB NOT NULL DEFAULT '{}',
    "target_profit_paise" BIGINT,
    "updated_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finance_assumptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_snapshots" (
    "id" UUID NOT NULL,
    "booking_id" UUID NOT NULL,
    "provider" TEXT NOT NULL,
    "booked_polyline" TEXT,
    "booked_distance_m" INTEGER NOT NULL,
    "booked_duration_s" INTEGER NOT NULL,
    "captured_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "route_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "trip_trace_points" (
    "id" BIGSERIAL NOT NULL,
    "booking_id" UUID NOT NULL,
    "driver_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "lat" DOUBLE PRECISION NOT NULL,
    "lng" DOUBLE PRECISION NOT NULL,
    "recorded_at" TIMESTAMP(3) NOT NULL,
    "speed_mps" DOUBLE PRECISION,
    "accuracy_m" DOUBLE PRECISION,
    "heading" DOUBLE PRECISION,

    CONSTRAINT "trip_trace_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "canonical_routes" (
    "id" UUID NOT NULL,
    "origin_geohash6" TEXT NOT NULL,
    "dest_geohash6" TEXT NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "sample_count" INTEGER NOT NULL DEFAULT 0,
    "median_distance_m" INTEGER,
    "median_duration_s" INTEGER,
    "distance_stddev_pct" DOUBLE PRECISION,
    "canonical_polyline" TEXT,
    "confidence" "ConfidenceLevel" NOT NULL DEFAULT 'NONE',
    "first_seen_at" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "canonical_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "route_edges" (
    "id" UUID NOT NULL,
    "from_cell" TEXT NOT NULL,
    "to_cell" TEXT NOT NULL,
    "vehicle_type" "VehicleType" NOT NULL,
    "traversal_count" INTEGER NOT NULL DEFAULT 0,
    "median_travel_s" DOUBLE PRECISION,
    "median_speed_mps" DOUBLE PRECISION,
    "last_seen_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "route_edges_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "place_clusters" (
    "id" UUID NOT NULL,
    "center_lat" DOUBLE PRECISION NOT NULL,
    "center_lng" DOUBLE PRECISION NOT NULL,
    "radius_m" DOUBLE PRECISION NOT NULL,
    "kind" "PlaceClusterKind" NOT NULL,
    "pickup_count" INTEGER NOT NULL DEFAULT 0,
    "drop_count" INTEGER NOT NULL DEFAULT 0,
    "idle_driver_count" INTEGER NOT NULL DEFAULT 0,
    "label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "place_clusters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "cities_code_key" ON "cities"("code");

-- CreateIndex
CREATE UNIQUE INDEX "users_phone_key" ON "users"("phone");

-- CreateIndex
CREATE UNIQUE INDEX "rider_profiles_user_id_key" ON "rider_profiles"("user_id");

-- CreateIndex
CREATE INDEX "rider_places_rider_id_idx" ON "rider_places"("rider_id");

-- CreateIndex
CREATE UNIQUE INDEX "drivers_user_id_key" ON "drivers"("user_id");

-- CreateIndex
CREATE UNIQUE INDEX "vehicles_reg_no_key" ON "vehicles"("reg_no");

-- CreateIndex
CREATE INDEX "vehicles_driver_id_idx" ON "vehicles"("driver_id");

-- CreateIndex
CREATE UNIQUE INDEX "rate_cards_city_id_vehicle_type_version_key" ON "rate_cards"("city_id", "vehicle_type", "version");

-- CreateIndex
CREATE UNIQUE INDEX "city_payment_configs_city_id_version_key" ON "city_payment_configs"("city_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "bookings_idempotency_key_key" ON "bookings"("idempotency_key");

-- CreateIndex
CREATE INDEX "bookings_rider_id_created_at_idx" ON "bookings"("rider_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_driver_id_created_at_idx" ON "bookings"("driver_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "bookings_city_id_status_idx" ON "bookings"("city_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "negotiations_booking_id_key" ON "negotiations"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "negotiation_messages_negotiation_id_seq_key" ON "negotiation_messages"("negotiation_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_booking_id_client_msg_id_key" ON "chat_messages"("booking_id", "client_msg_id");

-- CreateIndex
CREATE UNIQUE INDEX "chat_messages_booking_id_seq_key" ON "chat_messages"("booking_id", "seq");

-- CreateIndex
CREATE INDEX "call_sessions_booking_id_idx" ON "call_sessions"("booking_id");

-- CreateIndex
CREATE INDEX "driver_pings_driver_id_recorded_at_idx" ON "driver_pings"("driver_id", "recorded_at" DESC);

-- CreateIndex
CREATE INDEX "driver_pings_booking_id_recorded_at_idx" ON "driver_pings"("booking_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_booking_id_key" ON "payments"("booking_id");

-- CreateIndex
CREATE INDEX "ledger_entries_account_created_at_idx" ON "ledger_entries"("account", "created_at" DESC);

-- CreateIndex
CREATE INDEX "ledger_entries_booking_id_idx" ON "ledger_entries"("booking_id");

-- CreateIndex
CREATE UNIQUE INDEX "ratings_booking_id_rater_id_key" ON "ratings"("booking_id", "rater_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_assumptions_city_id_key" ON "finance_assumptions"("city_id");

-- CreateIndex
CREATE UNIQUE INDEX "route_snapshots_booking_id_key" ON "route_snapshots"("booking_id");

-- CreateIndex
CREATE INDEX "trip_trace_points_driver_id_recorded_at_idx" ON "trip_trace_points"("driver_id", "recorded_at");

-- CreateIndex
CREATE UNIQUE INDEX "trip_trace_points_booking_id_seq_key" ON "trip_trace_points"("booking_id", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "canonical_routes_origin_geohash6_dest_geohash6_vehicle_type_key" ON "canonical_routes"("origin_geohash6", "dest_geohash6", "vehicle_type");

-- CreateIndex
CREATE UNIQUE INDEX "route_edges_from_cell_to_cell_vehicle_type_key" ON "route_edges"("from_cell", "to_cell", "vehicle_type");

-- AddForeignKey
ALTER TABLE "rider_profiles" ADD CONSTRAINT "rider_profiles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rider_places" ADD CONSTRAINT "rider_places_rider_id_fkey" FOREIGN KEY ("rider_id") REFERENCES "rider_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "drivers" ADD CONSTRAINT "drivers_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "rate_cards" ADD CONSTRAINT "rate_cards_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "city_payment_configs" ADD CONSTRAINT "city_payment_configs_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_rider_id_fkey" FOREIGN KEY ("rider_id") REFERENCES "rider_profiles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bookings" ADD CONSTRAINT "bookings_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "negotiations" ADD CONSTRAINT "negotiations_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "negotiation_messages" ADD CONSTRAINT "negotiation_messages_negotiation_id_fkey" FOREIGN KEY ("negotiation_id") REFERENCES "negotiations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_messages" ADD CONSTRAINT "chat_messages_sender_id_fkey" FOREIGN KEY ("sender_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_sessions" ADD CONSTRAINT "call_sessions_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "call_sessions" ADD CONSTRAINT "call_sessions_caller_id_fkey" FOREIGN KEY ("caller_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_pings" ADD CONSTRAINT "driver_pings_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "driver_pings" ADD CONSTRAINT "driver_pings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_rater_id_fkey" FOREIGN KEY ("rater_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ratings" ADD CONSTRAINT "ratings_ratee_id_fkey" FOREIGN KEY ("ratee_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_assumptions" ADD CONSTRAINT "finance_assumptions_city_id_fkey" FOREIGN KEY ("city_id") REFERENCES "cities"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "route_snapshots" ADD CONSTRAINT "route_snapshots_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_trace_points" ADD CONSTRAINT "trip_trace_points_booking_id_fkey" FOREIGN KEY ("booking_id") REFERENCES "bookings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "trip_trace_points" ADD CONSTRAINT "trip_trace_points_driver_id_fkey" FOREIGN KEY ("driver_id") REFERENCES "drivers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
