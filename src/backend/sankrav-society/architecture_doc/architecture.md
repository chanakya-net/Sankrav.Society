# Backend boundaries

Domain owns business invariants and stays independent of all other projects.
Application owns use cases and persistence interfaces. Infrastructure implements those interfaces.
Api owns HTTP and assembles the application and infrastructure. Keep business rules out of controllers.

The health probe dispatches a readiness query through Wolverine and checks its ErrorOr result. It has no database dependency.
Add separate dependency checks when the API starts using external services.
