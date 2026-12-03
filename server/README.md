# Shared booking API (development foundation)

Install with Node 22: npm install --prefix server. Set DATABASE_URL, AUTH_ISSUER, AUTH_AUDIENCE and AUTH_JWKS_URL for a trusted HTTPS identity provider issuing UUID subjects and RS256 or ES256 tokens. Start with npm start --prefix server. The service binds to localhost only.

All /v1 routes require a verified bearer token. GET /v1/spots takes start (RFC3339) and hours (1–4). POST /v1/bookings takes spotId, start and hours. GET /v1/bookings returns the authenticated driver's history. POST /v1/bookings/:id/cancel cancels an eligible reservation. Price and conflict enforcement remain in PostgreSQL.

The integration tests require a disposable initialized PostgreSQL database. Test-only identity injection is confined to the test app factory. The production entry point requires JWKS verification. No provider is configured yet. Frontend integration, least-privilege database role, rate limits, idempotency, pagination, real inventory and production deployment are outstanding. Do not expose this service publicly yet.
