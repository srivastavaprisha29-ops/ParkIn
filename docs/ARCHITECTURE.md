# ParkIn architecture — current implementation

## Current boundaries

- **Browser demo:** `index.html`, `app.js`, and `style.css` offer fictional Bengaluru parking listings, browser-local search/filtering, local reservations, cancellation history and browser-only overlap prevention. The prototype does **not** make real bookings or share availability across devices.
- **Database foundation:** `db/001_inventory.sql` defines `parking_spots` and `bookings` with PostgreSQL exclusion-constraint protection against overlapping active reservation intervals, server-side hourly pricing, and cancellation scoped by a supplied driver ID. These functions are not connected to the frontend.
- **Trust boundary:** The SQL functions must only be invoked by a trusted backend that gets the driver and owner identity from verified authentication. Never allow a browser to supply arbitrary actor IDs for privileged database calls. No production APIs, identity integration, payments, owner verification, or real inventory exist yet.
- **Tests:** Playwright covers browser demo flows. `db/test_inventory.sql` covers sequential database behavior. Parallel-client booking stress tests are still required.

## Planned system

Browser frontend → authenticated API (Fastify/Node) → PostgreSQL booking/inventory tables. A separate payment adapter, verified owner-management APIs, map search and notifications will follow. The database exclusion constraint remains authoritative; neither localStorage nor model-predicted availability may replace it.

## Delivery guardrails

Keep demonstration listings clearly labeled. Do not expose database connection strings to browser clients. Introduce a migration runner before applying production schema changes; the initial SQL file is intended for a fresh local database. Backups, restoration tests, production observability and third-party approvals remain pending.
