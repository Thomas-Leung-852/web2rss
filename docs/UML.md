# web2rss — UML Diagrams

High-level diagrams showing what web2rss does and how it operates.

---

## 1. Use Case Diagram

```mermaid
graph TD
    User((User))

    subgraph web2rss
        UC1[Add / configure a site to monitor]
        UC2[View site list & poll status]
        UC3[Browse & edit feed items]
        UC4[Search / find duplicate items]
        UC5[Subscribe to RSS feed]
        UC6[Adjust app settings]
    end

    Poller([Background Poller])
    NewsReader((RSS Reader / newsLookup))

    User --> UC1
    User --> UC2
    User --> UC3
    User --> UC4
    User --> UC6

    Poller --> UC5
    NewsReader --> UC5

    UC1 -.triggers.-> Poller
```

**What this shows:** Users configure which websites to monitor and manage the resulting feeds through the web UI. A background poller continuously checks those sites and produces RSS feeds that any RSS reader (or newsLookup) can subscribe to.

---

## 2. Sequence Diagram — Text Mode

```mermaid
sequenceDiagram
    participant Poller as Background Poller
    participant Site as Target Website
    participant Scraper as DOM Scraper
    participant AI as AI Helper (optional)
    participant Store as Feed Store (JSON)
    participant RSS as RSS Feed (XML)

    Poller->>Site: Fetch page HTML
    Site-->>Poller: HTML content
    Poller->>Scraper: Extract article links & images
    Scraper-->>Poller: List of articles (title, url, date, image)

    opt Content classification enabled
        Poller->>AI: Classify / clean items
        AI-->>Poller: Filtered article list
    end

    Poller->>Store: Save new/updated items
    Poller->>RSS: Regenerate RSS XML
    Note over RSS: Feed available at /feeds/<slug>.xml
```

**What this shows:** For ordinary websites, the app fetches the page's HTML directly, extracts article links and details using simple page-reading logic, optionally filters them with AI, then saves and republishes the feed.

---

## 3. Sequence Diagram — Vision Mode

```mermaid
sequenceDiagram
    participant Poller as Background Poller
    participant Browser as Headless Browser
    participant Site as Target Website
    participant Vision as AI Vision Model
    participant Store as Feed Store (JSON)
    participant RSS as RSS Feed (XML)

    Poller->>Browser: Open page & take screenshot
    Browser->>Site: Load page (JS rendered)
    Site-->>Browser: Rendered page
    Browser-->>Poller: Screenshot image(s)

    Poller->>Vision: Analyze screenshot for articles
    Vision-->>Poller: Detected items (title, time, position)

    Poller->>Browser: Match detected items to page links
    Browser-->>Poller: Confirmed article URLs

    Poller->>Store: Save new/updated items
    Poller->>RSS: Regenerate RSS XML
    Note over RSS: Feed available at /feeds/<slug>.xml
```

**What this shows:** For sites that need a real browser to display content (JavaScript-heavy sites), the app takes a screenshot and uses an AI vision model to "read" the page visually, then matches what it sees back to actual links before saving the feed.

---

## Summary

- **Use Case Diagram**: who interacts with the app and what they can do.
- **Text Mode Sequence**: the simple, fast path for normal websites.
- **Vision Mode Sequence**: the fallback path for JavaScript-rendered sites, using screenshots + AI.

Both modes end the same way: items are stored and an RSS feed is generated, ready for any RSS reader to subscribe to.
