---
name: runbook
description: Team incident runbook — where to look first for each kind of alert
---
# Runbook

- High 5xx on <service>: check the last deploy, then the database connection pool.
- Consumer lag: check partition count and the slowest consumer.
