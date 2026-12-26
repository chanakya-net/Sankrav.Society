using Microsoft.EntityFrameworkCore;
using Sankrav.Identity.AspNetCore;

namespace Sankrav.Society.Infrastructure.Login;

public sealed class Attempts(LoginDatabase db) : IIdentityAttemptStore
{
    public async Task CreateAsync(string handleHash, string protectedAttempt, DateTimeOffset expires, CancellationToken ct) =>
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.attempts(hash,payload,expires) VALUES ({handleHash},{protectedAttempt},{expires})
            """, ct);

    public async Task<string?> ClaimAsync(string handleHash, DateTimeOffset now, CancellationToken ct)
    {
        var rows = await db.Database.SqlQuery<string>($"""
            UPDATE society_login.attempts SET stage=1
            WHERE hash={handleHash} AND stage=0 AND expires>{now} RETURNING payload
            """).ToListAsync(ct);
        return rows.SingleOrDefault();
    }

    public async Task<bool> StageAsync(string handleHash, string protectedEvidence, DateTimeOffset expires, CancellationToken ct) =>
        await db.Database.ExecuteSqlAsync($"""
            UPDATE society_login.attempts SET stage=2,payload={protectedEvidence},expires={expires}
            WHERE hash={handleHash} AND stage=1 AND expires>={expires}
            """, ct) == 1;

    public async Task<string?> TakeAsync(string handleHash, DateTimeOffset now, CancellationToken ct)
    {
        var rows = await db.Database.SqlQuery<string>($"""
            DELETE FROM society_login.attempts WHERE hash={handleHash} AND stage=2 AND expires>{now} RETURNING payload
            """).ToListAsync(ct);
        return rows.SingleOrDefault();
    }

    public async Task CancelAsync(string handleHash, CancellationToken ct) =>
        await db.Database.ExecuteSqlAsync($"DELETE FROM society_login.attempts WHERE hash={handleHash}", ct);
}
