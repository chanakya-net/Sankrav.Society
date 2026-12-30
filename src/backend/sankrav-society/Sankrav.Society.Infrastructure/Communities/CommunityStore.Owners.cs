using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Infrastructure.Communities;

public sealed partial class CommunityStore
{
    private sealed record PagedOwnerRow(
        int TotalCount,
        int FilteredCount,
        string? UnitKey,
        string? UnitNumber,
        string? OwnerName,
        string? Mobile,
        string? Email,
        decimal? MonthlyMaintenance);

    private static string EscapeLike(string value) =>
        value.Replace(@"\", @"\\", StringComparison.Ordinal)
            .Replace("%", @"\%", StringComparison.Ordinal)
            .Replace("_", @"\_", StringComparison.Ordinal);

    private static CommunityOwnersPage ToOwnersPage(PagedOwnerRow[] rows, int limit)
    {
        if (rows.Length == 0)
        {
            return new CommunityOwnersPage(0, 0, [], null);
        }

        var totalCount = rows[0].TotalCount;
        var filteredCount = rows[0].FilteredCount;
        var valid = rows.Where(r => r.UnitKey is not null).ToArray();
        var hasMore = valid.Length > limit;
        var slice = hasMore ? valid[..limit] : valid;
        var items = slice
            .Select(r => new CommunityOwnerRecord(r.UnitNumber!, r.OwnerName!, r.Mobile!, r.Email, r.MonthlyMaintenance))
            .ToArray();
        return new CommunityOwnersPage(totalCount, filteredCount, items, hasMore ? slice[^1].UnitKey : null);
    }

    public async Task<CommunityOwnersPage> ListOwnersPageAsync(int limit, string? after, string? query, CancellationToken ct)
    {
        var take = limit == 0 ? 0 : limit + 1;
        if (!string.IsNullOrWhiteSpace(query))
        {
            return await ListFilteredOwnersPageAsync(limit, take, after, query, ct);
        }

        var rows = await db.Database.SqlQuery<PagedOwnerRow>($"""
            WITH totals AS (
                SELECT count(*)::int AS total_count FROM society.units WHERE community = society.target_id()
            ),
            page_units AS MATERIALIZED (
                SELECT u.community, u.unit_key, u.number, u.monthly_maintenance
                FROM society.units u
                WHERE u.community = society.target_id()
                  AND ({after}::text IS NULL OR u.unit_key > {after})
                ORDER BY u.unit_key
                LIMIT {take}
            ),
            page_rows AS (
                SELECT p.unit_key, p.number, o.name, o.mobile, o.email, p.monthly_maintenance
                FROM page_units p
                JOIN society.ownerships x ON x.community = p.community AND x.unit_key = p.unit_key
                JOIN society.owners o ON o.community = x.community AND o.id = x.owner
            )
            SELECT
                t.total_count AS "TotalCount",
                t.total_count AS "FilteredCount",
                r.unit_key AS "UnitKey",
                r.number AS "UnitNumber",
                r.name AS "OwnerName",
                r.mobile AS "Mobile",
                r.email AS "Email",
                r.monthly_maintenance AS "MonthlyMaintenance"
            FROM totals t
            LEFT JOIN page_rows r ON true
            ORDER BY r.unit_key NULLS LAST
            """).ToArrayAsync(ct);
        return ToOwnersPage(rows, limit);
    }

    private async Task<CommunityOwnersPage> ListFilteredOwnersPageAsync(
        int limit,
        int take,
        string? after,
        string query,
        CancellationToken ct)
    {
        var pattern = "%" + EscapeLike(query) + "%";
        var compact = query.Replace(" ", "", StringComparison.Ordinal).Replace("-", "", StringComparison.Ordinal);
        var phonePattern = compact.Length > 0 ? "%" + EscapeLike(compact) + "%" : null;
        var rows = await db.Database.SqlQuery<PagedOwnerRow>($"""
            WITH unit_links AS MATERIALIZED (
                SELECT u.community, u.unit_key, u.number, u.monthly_maintenance, x.owner
                FROM society.units u
                JOIN society.ownerships x ON x.community = u.community AND x.unit_key = u.unit_key
                WHERE u.community = society.target_id()
            ),
            matched AS MATERIALIZED (
                SELECT u.unit_key, u.number, o.name, o.mobile, o.email, u.monthly_maintenance
                FROM unit_links u
                JOIN society.owners o ON o.community = u.community AND o.id = u.owner
                WHERE u.number ILIKE {pattern} ESCAPE '\'
                   OR o.name ILIKE {pattern} ESCAPE '\'
                   OR o.mobile ILIKE {pattern} ESCAPE '\'
                   OR ({phonePattern}::text IS NOT NULL AND o.mobile ILIKE {phonePattern} ESCAPE '\')
                   OR (o.email IS NOT NULL AND o.email ILIKE {pattern} ESCAPE '\')
            ),
            counts AS (
                SELECT
                    (SELECT count(*)::int FROM unit_links) AS total_count,
                    (SELECT count(*)::int FROM matched) AS filtered_count
            ),
            page_rows AS (
                SELECT m.unit_key, m.number, m.name, m.mobile, m.email, m.monthly_maintenance
                FROM matched m
                WHERE {after}::text IS NULL OR m.unit_key > {after}
                ORDER BY m.unit_key
                LIMIT {take}
            )
            SELECT
                c.total_count AS "TotalCount",
                c.filtered_count AS "FilteredCount",
                r.unit_key AS "UnitKey",
                r.number AS "UnitNumber",
                r.name AS "OwnerName",
                r.mobile AS "Mobile",
                r.email AS "Email",
                r.monthly_maintenance AS "MonthlyMaintenance"
            FROM counts c
            LEFT JOIN page_rows r ON true
            ORDER BY r.unit_key NULLS LAST
            """).ToArrayAsync(ct);
        return ToOwnersPage(rows, limit);
    }

    public Task<Receipt?> OwnerReceiptAsync(Guid requestId, CancellationToken ct) =>
        db.Database.SqlQuery<Receipt>($"""
            SELECT community AS "Community", fingerprint AS "Fingerprint" FROM society.owner_receipts
            WHERE community=society.target_id() AND actor=society.actor_id() AND request={requestId}
            """).SingleOrDefaultAsync(ct);

    public Task<string[]> ExistingUnitsAsync(string[] keys, CancellationToken ct) =>
        db.Database.SqlQuery<string>($"""
            SELECT unit_key AS "Value" FROM society.units WHERE community=society.target_id() AND unit_key=ANY({keys})
            """).ToArrayAsync(ct);

    public Task InsertOwnerReceiptAsync(Guid requestId, byte[] fingerprint, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.owner_receipts(community,actor,request,fingerprint)
            VALUES (society.target_id(),society.actor_id(),{requestId},{fingerprint})
            """, ct);

    public Task InsertOwnersAsync(OwnerRow[] rows, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(rows);
        var keys = rows.Select(row => row.UnitKey).ToArray();
        var numbers = rows.Select(row => row.UnitNumber).ToArray();
        var names = rows.Select(row => row.OwnerName).ToArray();
        var mobiles = rows.Select(row => row.Mobile).ToArray();
        var emails = rows.Select(row => row.Email).ToArray();
        return db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.units(community,unit_key,number)
            SELECT society.target_id(),k,n FROM unnest({keys},{numbers}) AS r(k,n);
            INSERT INTO society.owners(community,name,mobile,email)
            SELECT DISTINCT society.target_id(),n,m,e FROM unnest({names},{mobiles},{emails}) AS r(n,m,e)
            ON CONFLICT (community,mobile,name,email) DO NOTHING;
            INSERT INTO society.ownerships(community,unit_key,owner)
            SELECT society.target_id(),r.k,o.id FROM unnest({keys},{names},{mobiles},{emails}) AS r(k,n,m,e)
            JOIN society.owners o ON o.community=society.target_id() AND o.mobile=r.m AND o.name=r.n
                AND o.email IS NOT DISTINCT FROM r.e
            """, ct);
    }
}
