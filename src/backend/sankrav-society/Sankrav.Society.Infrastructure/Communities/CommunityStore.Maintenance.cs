using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Application.Features.Communities;

namespace Sankrav.Society.Infrastructure.Communities;

public sealed partial class CommunityStore
{
    private sealed record OtherMaintenanceRow(int Total, string UnitNumber, decimal Amount);

    public async Task<OtherMaintenance> ListOtherMaintenanceAsync(decimal amount, int limit, CancellationToken ct)
    {
        var rows = await db.Database.SqlQuery<OtherMaintenanceRow>($"""
            SELECT count(*) OVER ()::int AS "Total", number AS "UnitNumber", monthly_maintenance AS "Amount"
            FROM society.units
            WHERE community=society.target_id() AND monthly_maintenance<>{amount}
            ORDER BY unit_key
            LIMIT {limit}
            """).ToArrayAsync(ct);
        var listed = rows.Select(row => new KeptMaintenance(row.UnitNumber, row.Amount)).ToArray();
        return new OtherMaintenance(rows.Length == 0 ? 0 : rows[0].Total, listed);
    }

    public Task<int> FillMaintenanceAsync(decimal amount, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"""
            UPDATE society.units SET monthly_maintenance={amount}
            WHERE community=society.target_id() AND monthly_maintenance IS NULL
            """, ct);

    // Returns the stored flat number and amount, which can differ in case and scale from the request.
    public async Task<UnitMaintenance?> SetMaintenanceAsync(string unitKey, decimal? amount, CancellationToken ct)
    {
        var rows = await db.Database.SqlQuery<UnitMaintenance>($"""
            UPDATE society.units SET monthly_maintenance={amount}
            WHERE community=society.target_id() AND unit_key={unitKey}
            RETURNING number AS "UnitNumber", monthly_maintenance AS "Amount"
            """).ToArrayAsync(ct);
        return rows.SingleOrDefault();
    }
}
