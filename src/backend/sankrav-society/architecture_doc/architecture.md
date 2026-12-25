# Backend boundaries

Domain owns business invariants and stays independent of all other projects.
Application owns use cases and persistence interfaces. Infrastructure implements those interfaces.
Api owns HTTP and assembles the application and infrastructure. Keep business rules out of controllers.

The health probe dispatches a readiness query through Wolverine and checks its ErrorOr result. It has no database dependency.
Add separate dependency checks when the API starts using external services.

## Login

MVC owns the antiforgery bootstrap, session query, local logout and signed-out page. The existing
runtime SDK owns protocol and private receiver endpoints. Its verified callback dispatches OpenSession
through Wolverine. Only a committed admission produces a cookie. Each protected read checks the provider
online and rechecks the local session after the network call. Login confers no apartment access.

EF Core executes parameterized PostgreSQL statements. Admission takes a shared progress lock before
checking blocks and writing the unique issuer/subject link, durable signal and session. Inbox and snapshot
writers take the exclusive lock first, then block affected bindings and revoke sessions before acknowledgement.
Local logout updates just the targeted session. No network operation runs under the progress lock.
An independent snapshot cursor repairs missed deliveries. Pending signals retain their ID across retries.

LoginDatabase is the EF Core unit of work. ISessionStore owns the transactional admission operation.
There are no tracked login entities to map. The migration defines each table and the SQL projections
produce read models. Use PostgreSQL 15 or newer for NULLS NOT DISTINCT. A local expiry check is
performed separately before and after the provider round trip so a session expiring during the call
cannot be used. The verifier samples its clock once when the provider answer arrives.
