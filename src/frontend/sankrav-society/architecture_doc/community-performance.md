# Community loading and bundle measurements

Local arm64 production builds on 26 December 2026 with Node 24, Angular 22 and Chromium.
The measurements use simulated endpoints. They do not establish live Identity or mobile device latency.

## Sign-in cost

The startup entry point in the shared UI package exports the controls needed for sign-in.
The segmented theme picker defers its optional popover. Unused asynchronous animation
registration was removed. The application loads the chooser, registration, home and
administrator rename views on demand. Rename downloads only when the dialog is requested.

| Asset | Main branch | Final build |
| --- | ---: | ---: |
| Initial JavaScript, raw / estimated transfer | 456.80 / 112.33 kB | 439.66 / 102.63 kB |
| Initial CSS, raw / estimated transfer | 22.84 / 4.25 kB | 25.28 / 4.79 kB |
| Total initial, raw / estimated transfer | 479.64 / 116.58 kB | 464.94 / 107.43 kB |
| Sign-in JavaScript and CSS through idle, Brotli quality 11 | 118,003 B | 109,074 B |

The last row counts the startup script, initial JavaScript, styles and login chunk requested
in a cold Chromium sign-in visit through 750 ms after the button appears. Compress each
file independently. The reduction was 8,929 bytes (7.6%). These figures exclude fonts,
images and HTML. The final build meets the 650 kB initial and 7 kB component style limits.

## Loading policy

On return from Identity, fetch the community routes and entry component in parallel with
completion and session verification. Do not prefetch tenant data or delay the redirect.
Skip prefetch for data-saving connections, slow-2g and 2g. A normal anonymous visit
downloads no community screen.

Compare five cold Chromium runs per variant with local gzipped assets. The desktop mocks
answer immediately. The mobile profile uses 4× CPU slowdown, 150 ms network latency,
1.6 Mbps down and 750 kbps up. Mobile callback mocks add 120 ms for completion and
80 ms for session verification. Callback timing starts at navigation and ends when the
two-membership chooser heading appears. The desktop switch includes opening the menu,
selecting another community and waiting for its verified heading.

| Timing in ms, median / p75 | Original sign-in | Demand loading | Callback prefetch experiment | Final build |
| --- | ---: | ---: | ---: | ---: |
| Mobile sign-in usable | 1560 / 1564 | 1476 / 1478 | 1450 / 1451 | 1446 / 1454 |
| Mobile sign-in largest contentful paint | 1520 / 1520 | 1428 / 1428 | 1416 / 1416 | 1404 / 1412 |
| Desktop callback to chooser | — | 115 / 117 | 64 / 64 | 63 / 64 |
| Mobile callback to chooser | — | 3067 / 3075 | 2548 / 2555 | 2543 / 2546 |
| Desktop community switch | — | 101 / 101 | 97 / 99 | 100 / 100 |

Prefetch reduced median mobile callback time by 519 ms (16.9%) in the paired experiment.
The final mobile callback p75 **missed the proposed 2 s target by 546 ms**. The mobile
sign-in paint and desktop switch met their 2.5 s and 500 ms targets. The small sample
and synthetic delays limit generalization. No throttled mobile switch result was recorded.

## Memory

With Chrome performance metrics enabled, force collection before and after 100 alternating
community URL changes. Wait for the expected heading after every change. Used JavaScript
heap rose from 4.71 to 6.45 MB and reached 7.03 MB at 300 switches. In a separate run using
history replacement, heap rose from 6.18 MB at 100 switches to 7.25 MB at 1,000 switches.
The browser reported 483 DOM nodes and 40 JavaScript event listeners at every 100-switch
checkpoint. Heap growth slowed but did not disappear. These measurements include runtime
warm-up and browser instrumentation. They cannot establish a zero-growth guarantee.

A follow-up run clearing browser timing entries between batches measured 7,256,076 bytes
at 1,000 switches and 7,258,460 bytes at 2,000, with the same DOM and listener counts.
