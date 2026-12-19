---
name: design-qa
description: Visual QA against the design (Figma)
priority: 2
signals:
  keywords: [figma, pixel, "design qa", "matches the design", "visual check"]
mcp:
  allow: ["playwright_browser_*"]
skills:
  allow: ["beta-design-qa"]
permissions:
  - { action: edit, resource: "*", effect: ask }
---
Beta: open the page with playwright, take screenshots, list differences from Figma.
