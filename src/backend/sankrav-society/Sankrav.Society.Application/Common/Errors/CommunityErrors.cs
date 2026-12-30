using ErrorOr;

namespace Sankrav.Society.Application.Common.Errors;

public static partial class Errors
{
    public static class Communities
    {
        public static Error InvalidOwners(string[] fields) =>
            Error.Validation("Community.InvalidOwners", "Check owner details.", new() { ["fields"] = fields });
        public static Error UnitExists(string[] fields) =>
            Error.Conflict("Community.UnitExists", "Unit already registered.", new() { ["fields"] = fields });
        public static Error InvalidMaintenance(string[] fields) =>
            Error.Validation("Community.InvalidMaintenance", "Check the maintenance amount.", new() { ["fields"] = fields });
        public static Error UnitMissing => Error.NotFound("Community.UnitMissing", "Unit unavailable.");
        public static Error Csrf => Error.Forbidden("Community.Csrf", "Refresh the form.");
        public static Error Missing => Error.NotFound("Community.Missing", "Community unavailable.");
        public static Error Denied => Error.Forbidden("Community.Denied", "Administrator access required.");
        public static Error Stale => Error.Conflict("Community.Stale", "Refresh the community.");
        public static Error Reused => Error.Conflict("Community.Reused", "Request already used.");
    }
}
