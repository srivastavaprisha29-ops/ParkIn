# Release acceptance register

This is an engineering closure register, not a replacement for the original implementation plan. No production release is claimed.

| Area | Implemented evidence | Outstanding acceptance |
|---|---|---|
| Repository and local development | PostgreSQL Compose and CI; audited root/server lockfiles with npm ci | Protected release branch, staging and restore drill |
| Discovery | Server search, coordinates, MapLibre markers, hourly/day/month inventory | Street tiles, address geocoding, travel time, persistent authenticated favorites, consistent extended filters |
| Backend | Fastify, PostgreSQL migrations, restricted API role | Production database, migration upgrade and backup/restore verification |
| Identity | JWT verification, role checks, moderation | Hosted identity, normal sign-in/session UX, account recovery |
| Reservations | Transactional exclusion, holds, retries, cancellation boundaries (#82), extended visits; HTTP/PostgreSQL lifecycle (#87) | Live facility and payment-integrated lifecycle |
| Payments | Provider adapter, intent and capture reconciliation tests | Worker integration outstanding; sandbox checkout, refund, settlement, payment/booking consistency |
| Passes | QR generation, replay-safe redemption, repeat entry and exit; PR #81 API regression | Physical scanner and real facility verification |
| Owner | Inventory, facilities, hours, closures, analytics | Production workflow acceptance |
| Recommendations | Price, distance, amenity factors | Remaining original factors and evaluation |
| ML | Synthetic forecast, monitoring and no-show experiments | Authorized real data, independent validation, deployment eligibility |
| Trust/admin | Roles, applications, moderation, support, audit | Production authorization and support acceptance |
| UI | Driver, operator, owner, admin, account development consoles; real Chromium driver lifecycle CI (hour/day/month, synthetic identities) | Integrated sign-in, responsive/accessibility and other role browser acceptance |
| Security and scalability | Actor isolation, restricted DB role, rate limiting (#84), dependency audit (#85), 200-request contention test (#86) | Production monitoring and environment-specific performance verification |
| Release | Six CI workflows, including locked dependency audit and browser/database integration | Staging smoke, migration/restore, production deployment and live acceptance |

## Closure order

1. Merge verified outstanding changes; reconcile superseded PRs without losing unique tests.
2. Complete independently executable integration, security and browser-to-database tests.
3. Prepare external configuration instructions. Do not request credentials in chat.
4. Activate identity, database, payment sandbox, maps and hosting with authorized configuration.
5. Validate physical access, real facilities and real data separately.
6. Release only after applicable original acceptance criteria are verified.

The static demo uses fictional data. Synthetic ML results do not establish real-world accuracy. Booking value is not settled revenue. The payment worker execution restriction remains unresolved; no workaround is implied.
