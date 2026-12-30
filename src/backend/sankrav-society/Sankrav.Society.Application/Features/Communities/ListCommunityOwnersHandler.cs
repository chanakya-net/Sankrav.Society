using ErrorOr;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Features.Communities;

public sealed record ListCommunityOwners(
    string SessionHash,
    Guid Id,
    int Limit = 25,
    string? After = null,
    string? Query = null);

public sealed record CommunityOwnerRecord(
    string UnitNumber,
    string OwnerName,
    string Mobile,
    string? Email,
    decimal? MonthlyMaintenance);

public sealed record CommunityOwnersPage(
    int TotalCount,
    int FilteredCount,
    CommunityOwnerRecord[] Items,
    string? NextCursor);

public static class ListCommunityOwnersHandler
{
    public const int DefaultLimit = 25;
    public const int MaxLimit = 100;
    public const int MaxQueryLength = 120;
    public const int MaxCursorLength = 40;

    public static async Task<ErrorOr<CommunityOwnersPage>> Handle(
        ListCommunityOwners query,
        ICommunityStore store,
        CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(query);
        ArgumentNullException.ThrowIfNull(store);
        if (query.Query is not null && query.Query.Any(char.IsControl))
        {
            return Errors.Communities.InvalidOwners(["q"]);
        }

        var trimmedQuery = string.IsNullOrWhiteSpace(query.Query) ? null : query.Query.Trim();
        if (trimmedQuery is { Length: > MaxQueryLength })
        {
            return Errors.Communities.InvalidOwners(["q"]);
        }

        if (query.After is not null && query.After.Any(char.IsControl))
        {
            return Errors.Communities.InvalidOwners(["after"]);
        }

        var trimmedAfter = string.IsNullOrWhiteSpace(query.After) ? null : query.After.Trim();
        if (trimmedAfter is { Length: > MaxCursorLength })
        {
            return Errors.Communities.InvalidOwners(["after"]);
        }

        // Zero asks for the counts alone, so callers that show no residents never receive them.
        var limit = query.Limit < 0 ? DefaultLimit : Math.Min(query.Limit, MaxLimit);
        var after = trimmedAfter?.ToUpperInvariant();
        await using var tx = await store.BeginAsync(ct);
        if (!await store.ScopeSessionAsync(query.SessionHash, query.Id, ct))
        {
            return Errors.Login.Invalid;
        }

        var detail = await store.FindAsync(query.Id, ct);
        if (detail is null)
        {
            return Errors.Communities.Missing;
        }

        if (!detail.Roles.Contains(Community.Administrator, StringComparer.Ordinal))
        {
            return Errors.Communities.Denied;
        }

        return await store.ListOwnersPageAsync(limit, after, trimmedQuery, ct);
    }
}
