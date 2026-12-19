---
name: investigate
description: Incident, alert or bug root-cause analysis (read-only)
priority: 2
signals:
  keywords: [incident, alert, outage, "root cause", rca, error, exception, 5xx, latency, timeout, oncall, on-call, investigate, "why did", crash, hata, "kök neden", araştır]
  patterns: ["\\bINC-\\d+", "https?://\\S*(grafana|kibana|sentry|datadog|newrelic|pagerduty|opsgenie)\\S*"]
permissions:
  - { action: edit, resource: "*", effect: ask }
  - { action: shell, resource: "git push*", effect: deny }
---
This is an investigation. Ask before changing any code or data.
1. Pin down the symptoms and the time window first.
2. Write 2-4 hypotheses; confirm or rule out each with evidence (logs, metrics, code lines).
3. Do not conclude without evidence; mark anything unconfirmed as "not verified".
4. End with: root cause, impact, mitigation, follow-up actions.
Answer in the user's language.
