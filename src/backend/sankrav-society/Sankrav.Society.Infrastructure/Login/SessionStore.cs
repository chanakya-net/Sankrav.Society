using Microsoft.EntityFrameworkCore;
using Sankrav.Society.Application.Features.Login;

namespace Sankrav.Society.Infrastructure.Login;

public sealed class SessionStore(LoginDatabase db) : ISessionStore
{
    public async Task<bool> OpenAsync(OpenSession command, VerifiedSession status, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(command);
        ArgumentNullException.ThrowIfNull(status);
        var user = command.Identity;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        // Multiple admissions can run together. Inbox and snapshot writes take the exclusive lock.
        await db.Database.ExecuteSqlRawAsync("SELECT singleton FROM society_login.progress FOR SHARE", ct);
        var denied = await db.Database.SqlQuery<bool>($"""
            SELECT EXISTS (SELECT FROM society_login.blocks
                WHERE (subject={user.Subject} OR sid={user.Sid})
                AND (subject IS NULL OR subject={user.Subject}) AND (sid IS NULL OR sid={user.Sid})
                AND (sid IS NOT NULL OR through_time>={user.AuthTime} OR below_revision>{user.Revision})) AS "Value"
            """).SingleAsync(ct);
        if (denied)
        {
            return false;
        }

        var created = await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.links(issuer,subject) VALUES ({user.Issuer},{user.Subject})
            ON CONFLICT DO NOTHING
            """, ct);
        var link = await db.Database.SqlQuery<Guid>($"""
            SELECT id AS "Value" FROM society_login.links WHERE issuer={user.Issuer} AND subject={user.Subject}
            """).SingleAsync(ct);
        if (created == 1)
        {
            await db.Database.ExecuteSqlAsync($"INSERT INTO society_login.signals(link) VALUES ({link})", ct);
        }

        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.sessions(hash,link,sid,revision,auth_time,evaluated,expires)
            VALUES ({command.Hash},{link},{user.Sid},{user.Revision},{user.AuthTime},{status.Evaluated},{status.Expires})
            """, ct);
        await tx.CommitAsync(ct);
        return true;
    }

    public Task<Evidence?> FindAsync(string hash, CancellationToken ct) =>
        db.Database.SqlQuery<Evidence>($"""
            SELECT issuer AS "Issuer",subject AS "Subject",sid AS "Sid",revision AS "Revision",auth_time AS "AuthTime"
            FROM society_login.sessions JOIN society_login.links ON link=id
            WHERE hash={hash} AND NOT revoked AND expires>now()
            """).SingleOrDefaultAsync(ct);

    public async Task RevokeAsync(string hash, CancellationToken ct) =>
        await db.Database.ExecuteSqlAsync($"UPDATE society_login.sessions SET revoked=true WHERE hash={hash}", ct);
}
