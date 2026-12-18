# AQUANEX — Database Backup, Migration Safety & Recovery Guide

**Database:** MySQL 8.x managed via Prisma ORM (`backend/prisma/schema.prisma`)  
**Applied Migrations (Phases 1–7):**
1. `20261214172200_init_aquanex_schema`
2. `20261214181500_phase4_incident_workflow`
3. `20261215123800_phase5_tanker_ground_team_assignment`
4. `20261215125000_phase6_notification_management`
5. `20261215130500_phase7_iot_sensor_integration`

---

## 1. Automated Backup Strategy

1. **Managed Provider Snapshots:** Enable daily automated full snapshots (minimum 7–30 day retention) and point-in-time recovery (PITR / binary logs) on your managed MySQL provider.
2. **Pre-Migration Logical Backup (`mysqldump`):** Always take an atomic logical dump before applying any future schema migration:
   ```bash
   mysqldump \
     --host=<MYSQL_HOST> \
     --port=<PORT> \
     --user=<BACKUP_USER> \
     --password \
     --single-transaction \
     --routines \
     --triggers \
     --set-gtid-purged=OFF \
     aquanex_db > aquanex_pre_migration_$(date -u +%Y%m%dT%H%M%SZ).sql
   ```
3. Store backup artifacts in encrypted object storage separate from the application container; never store `.sql` dumps inside the Git repository.

---

## 2. Safe Migration & Rollback Policy

- **Allowed in Production:** `npx prisma migrate deploy` and `npx prisma migrate status`.
- **Prohibited in Production:** `npx prisma migrate reset`, `npx prisma migrate dev`, `npx prisma db push --accept-data-loss`, or dropping tables manually.
- **Additive-First Rule:** Prefer additive migrations (new nullable columns, new tables, new indexes) before deprecating old columns so application rollbacks do not fail on missing fields.
- **Recovery on Failed Deployment:**
  1. Immediately revert the Render service to the previous healthy release image.
  2. Check `npx prisma migrate status` against production `DATABASE_URL`.
  3. If a migration failed mid-way and corrupted schema state, restore the pre-migration `mysqldump` or PITR snapshot onto a staging instance first, verify row counts across `users`, `incidents`, `tanker_bookings`, `sensor_devices`, and `sensor_readings`, then promote/restore carefully.

---

## 3. Restore Drill Checklist

Run periodic restore verification against a **staging/disposable** MySQL schema (never production):
1. Restore latest snapshot/dump to `aquanex_restore_test`.
2. Run `DATABASE_URL=... npx prisma migrate status` -> verify `Database schema is up to date!`.
3. Verify critical table counts and foreign keys (`users`, `localities`, `incidents`, `assignments`, `tanker_resources`, `tanker_bookings`, `notifications`, `status_history`, `sensor_devices`, `sensor_readings`, `sensor_alerts`).
4. Confirm `backend` starts cleanly against the restored schema and `GET /api/v1/health/ready` returns `200 OK`.
