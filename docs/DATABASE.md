# TULNAD Database

PostgreSQL, reached only by the backend through `DATABASE_URL` in `server/.env`. The schema is defined as versioned migrations in `server/lib/migrations.mjs` and applied at start-up (never dropping data). Money columns are `NUMERIC(12,2)`, timestamps `BIGINT` epoch milliseconds, coordinates `DOUBLE PRECISION`. Connection, integrity rules, transactions, backups and test results: [DATABASE-CONNECTION-AND-INTEGRATION.md](DATABASE-CONNECTION-AND-INTEGRATION.md).

```mermaid
erDiagram
  users ||--o{ sessions : has
  users ||--o{ places : saves
  users ||--o{ bookings : books
  captains ||--o{ captain_sessions : has
  captains ||--|| captain_vehicles : drives
  captains ||--o{ captain_documents : uploads
  captains ||--|| captain_presence : "live location"
  captains ||--o{ captain_availability_log : "online sessions"
  captains ||--o{ bookings : "assigned to"
  captains ||--o{ ride_offers : receives
  captains ||--o{ captain_ledger : earns
  captains ||--o{ captain_payouts : "paid via"
  bookings ||--o{ booking_events : timeline
  bookings ||--o{ ride_offers : "offered as"
  bookings ||--o{ ride_track : "GPS trail"
  bookings ||--o{ booking_messages : chat
```

## Customer tables (existing)

| Table | Key columns |
| :--- | :--- |
| `users` | `id`, `name`, `mobile` (unique), `email` (unique), `password_hash` (scrypt), `preferences_json` (emergency contacts), `created_at` |
| `sessions` | `token_hash` (SHA-256), `user_id`, `expires_at` |
| `otps` | `mobile` = lookup key (`<mobile>` for customer login, `captain:<purpose>:<mobile>` for captain flows), `code_hash`, `expires_at`, `attempts` |
| `places` | `id`, `user_id`, `name`, `address`, `category`, `lat`, `lng`, `photo_file`, `photo_version` |

## Captain tables

| Table | Key columns |
| :--- | :--- |
| `captains` | `status` (`DRAFT`, `PENDING_VERIFICATION`, `APPROVED`, `ACTIVE`, `REJECTED`, `SUSPENDED`), `status_reason`, `mobile_verified_at`, `licence_number`, `id_type`, `id_last4`, `pan_last4`, `rating_sum`, `rating_count` |
| `captain_sessions` | `token_hash`, `captain_id`, `expires_at` |
| `captain_vehicles` | `captain_id` (unique), `category`, `reg_number` (unique), `model`, `colour` |
| `captain_documents` | `captain_id` + `type` (unique), `file`, `mime`, `status` (`PENDING`, `APPROVED`, `REJECTED`), `note`, `version` |
| `captain_presence` | `captain_id`, `online`, `lat`, `lng`, `accuracy`, `heading`, `speed`, `loc_at` |
| `captain_availability_log` | `online_at`, `offline_at`, `offline_reason` (`CAPTAIN`, `LOCATION_LOST`, `ACCOUNT_STATUS`) |

## Booking tables (shared by both websites)

| Table | Key columns |
| :--- | :--- |
| `bookings` | `code` (unique `TN######`), `customer_id`, `captain_id`, `vehicle`, pickup/drop address + `lat`/`lng`, `stops_json`, estimate (`est_distance_km`, `est_duration_min`, `est_fare`, `est_fare_json`), `payment_method`, `payment_status`, `instructions`, `status`, `otp`, `otp_attempts`, `otp_locked_until`, `request_key` (unique per customer), `scheduled_for`, status timestamps, cancellation (`cancelled_by`, `cancel_reason`, `cancel_fee`), final (`final_distance_km`, `final_duration_min`, `final_fare`, `final_fare_json`, `commission`, `captain_earning`, `platform_fee`), `rating`, `feedback`. `stops_json` holds `[{address, lat, lng}]` (older bookings may hold plain addresses) |
| `booking_events` | `booking_id`, `status`, `actor` (`customer`, `captain`, `system`), `note`, `at` (audit trail / timeline) |
| `ride_offers` | `booking_id` + `captain_id` (unique), `status` (`OFFERED`, `ACCEPTED`, `REJECTED`, `EXPIRED`, `CLOSED`, `CANCELLED_BY_CAPTAIN`), `distance_km`, `eta_min`, `offered_at`, `expires_at` |
| `ride_track` | `booking_id`, `phase`, `lat`, `lng`, `accuracy`, `at` |
| `booking_messages` | `booking_id`, `sender_role`, `body`, `created_at` |

## Management tables

| Table | Key columns |
| :--- | :--- |
| `admin_users` | `name`, `email`, `password_hash`, `role` (`SUPER_ADMIN`, `OPERATIONS_MANAGER`, `CAPTAIN_MANAGER`, `CUSTOMER_SUPPORT`, `FINANCE_MANAGER`, `REGIONAL_MANAGER`), `region`, `status`, `must_change_password` |
| `admin_sessions` | `token_hash`, `admin_id`, `expires_at` (12 h), `last_seen_at` (idle check) |
| `admin_role_permissions` | `role`, `permission` (editable matrix) |
| `admin_password_resets` | `token_hash`, `admin_id`, `expires_at` |
| `admin_audit` | `admin_id`, `admin_name`, `action`, `target`, `details_json` (old and new values), `at` |
| `platform_settings` | `key` (`dispatch`, `ride`, `visibility`, `serviceAreas`, `autoDispatchEnabled`), `value_json`, `updated_by` |
| `vehicle_categories` | `key`, `label`, `enabled`, `base_fare`, `per_km`, `per_min`, `min_fare`, `waiting_per_min`, `free_waiting_min`, `cancel_fee`, `night_multiplier/start/end`, `surge_multiplier`, `peak_windows_json`, `match_radius_km`, `requires_permit`, `stop_fee` |
| `pricing_history` | `entity` (category key, `commission`, `serviceAreas`…), `admin_id`, `admin_name`, `old_json`, `new_json`, `at` |
| `promotions` | `code`, `discount_type`, `value`, `min_fare`, `max_discount`, `starts_at`, `ends_at`, `vehicles_json` (empty = all), `eligibility` (`ALL`, `NEW_CUSTOMERS`), `usage_limit`, `per_customer_limit`, `enabled` |
| `promo_redemptions` | `promo_id`, `booking_id` (unique), `customer_id`, `discount`, `status` (`RESERVED`, `REDEEMED`, `RELEASED`) |
| `case_events` | `case_id`, `kind` (`CREATED`, `NOTE` (internal), `REPLY` (to the requester), `STATUS`, `ASSIGNED`, `PRIORITY`), `body`, `actor`, `at` |
| `refunds` | `booking_id`, `case_id`, `customer_id`, `amount`, `reason`, `status` (`REQUESTED`, `APPROVED_PENDING_PROVIDER`, `COMPLETED`, `REJECTED`), `provider_ref` |
| `notification_campaigns` | `title`, `body`, `audience_json`, `channels_json` (delivered / skipped), `recipients`, `sent_by` |

Columns added to existing tables: `users.status/status_reason`; `bookings.promo_code/discount/final_payable/service_area/waiting_min`; `captain_documents.expires_on/reviewed_by`; `support_tickets.code/category/priority/assigned_admin_id/resolution/updated_at`; `captain_payouts.utr/created_by/confirmed_at`; `sos_events.case_id`.

## Money, notifications, safety

| Table | Key columns |
| :--- | :--- |
| `captain_ledger` | `type` (`EARNING`, `CASH_COLLECTED`, `INCENTIVE`, `CANCELLATION_COMPENSATION`, `PAYOUT`), `amount` (₹, signed), `booking_id`, `payout_id`, `dedupe_key` (unique per captain). Wallet balance = `SUM(amount)` |
| `captain_payouts` | `amount`, `method`, `reference`, `utr`, `status` (`PENDING` → `CONFIRMED` with a UTR, or `FAILED`); the wallet is debited only on confirmation |
| `notifications` | `recipient_role`, `recipient_id`, `type`, `title`, `body`, `data_json`, `dedupe_key` (unique per recipient), `read_at` |
| `sos_events` | `role`, `actor_id`, `booking_id`, `lat`, `lng`, `note`, `status` |
| `support_tickets` | Support cases: `code` (`CS-00001`), `role`, `actor_id`, `category`, `priority`, `subject`, `message`, `status` (`OPEN`, `IN_PROGRESS`, `ESCALATED`, `RESOLVED`, `CLOSED`), `assigned_admin_id`, `resolution` |
| `customer_wallet_ledger` | Customer wallet: `type` (`TOPUP`, `RIDE_PAYMENT`, `REFUND`, `ADJUSTMENT`), `amount` (₹, signed), `booking_id`, `reference`, `dedupe_key` (unique per customer). Balance = `SUM(amount)`; a wallet-paid ride is debited in the completion transaction |
| `schema_migrations` | Applied migration versions |

Files live under `server/data/uploads/`:
- customers: `<userId>/…`
- captains: `captains/<captainId>/…`

All file names are random and are only served through authorised endpoints.
