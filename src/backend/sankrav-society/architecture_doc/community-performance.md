# Community performance checks

Local arm64 Release measurements, 26 December 2026. These are development measurements
with synthetic data and disposable PostgreSQL 17. They do not predict production capacity.

## Query and model selection

Compare the same keyless directory projection with normal LINQ and explicit EF compiled queries.
Use a restricted role with transaction-local scope, warm each case, alternate order and take
the median of five batches of 100 reads each. The times below are batch means in microseconds
per call, including database round trips. Allocations are process-wide managed bytes per call.

| Read | Memberships | Ordinary µs | Compiled µs | Ordinary bytes | Compiled bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| List | 0 | 317 | 287 | 7,880 | 2,440 |
| List | 1 | 334 | 298 | 8,336 | 2,928 |
| List | 10 | 350 | 334 | 11,960 | 6,552 |
| List | 100 | 593 | 528 | 47,488 | 42,256 |
| Detail | 1 | 310 | 288 | 8,000 | 3,680 |
| Detail | 10 | 343 | 300 | 8,000 | 3,680 |
| Detail | 100 | 323 | 311 | 7,912 | 3,680 |

Keep both compiled queries. The clearest improvement is allocation per call. A separate
cold test in five fresh processes per variant measured context setup through first query
translation, without opening a connection. Median time went from 242 to 178 ms and managed
allocations from 3.21 to 2.88 MB with a generated model. Regenerate it for release builds.
No compiled delegate contains a tenant identifier or an open connection.

A separate loop performed 3,000 detail operations with a fresh context per operation.
After forced collection every 500 operations, live managed memory ranged from 4,628,704
to 4,628,888 bytes. This covers the data path only. Peak resident memory was unavailable.

## API workload

Use the integration host with simulated Identity status, a valid cookie and antiforgery token,
and real PostgreSQL. Run one warm-up and five measured batches of 50 requests at each
concurrency. Time through reading the response. Test accounts start with 0, 1, 10 or 100
memberships. Writes add records during the test. Parallel renames use separate records,
and creates contend for the same actor link. The table shows the 100-membership case with
25 concurrent callers. Each number is the median across batches.

| Operation | p50 ms | p95 ms | p99 ms | Requests/s | Managed bytes/request |
| --- | ---: | ---: | ---: | ---: | ---: |
| List | 4.76 | 7.13 | 7.52 | 4,404 | 247,574 |
| Detail | 2.78 | 5.33 | 6.55 | 6,145 | 187,303 |
| Rename | 5.99 | 8.91 | 10.06 | 3,645 | 210,967 |
| Create | 25.20 | 31.55 | 33.52 | 871 | 257,493 |

Across tested populations and 1 or 25 callers, the largest median batch p95 was 8.89 ms for
reads and 40.78 ms for writes. Allocations include the test client, mocks and host. The p99
of a 50-request batch is its maximum. Use a larger deployment load test before sizing.
No production network, ingress or live provider latency is included.
