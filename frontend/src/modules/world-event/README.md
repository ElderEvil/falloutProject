# world-event

Server-wide "Week of ..." rotation: the running week's bane and boon, the shared bounty ladder, this
vault's share and payout, and next week's name. Payouts are automatic at week end; there is nothing to claim.
Transport: 10s polling of `GET /api/v1/vaults/:id/world-event` via `usePolling`. Week starts and payouts
also arrive as notifications (toast + bell) through `NotificationBell`.
Week icons live in `models/weeks.ts`, because the offline icon subset only sees source literals.
The view is unreachable and the nav item hidden unless the backend `world_events` flag is on (default off).
