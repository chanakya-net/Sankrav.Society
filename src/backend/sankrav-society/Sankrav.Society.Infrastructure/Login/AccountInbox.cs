using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Sankrav.Identity.AspNetCore;
using Sankrav.Identity.Contracts;

namespace Sankrav.Society.Infrastructure.Login;

public sealed class AccountInbox(LoginDatabase db) : IIdentityInbox
{
    public async Task<bool> CommitAsync(Delivery delivery, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(delivery);
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("SELECT singleton FROM society_login.progress FOR UPDATE", ct);
        foreach (var item in delivery.Events)
        {
            var bytes = JsonSerializer.SerializeToUtf8Bytes(item, ContractJson.Default.LifecycleEvent);
            var digest = Convert.ToHexString(SHA256.HashData(bytes));
            var seen = await db.Database.SqlQuery<string>($"""
                SELECT digest AS "Value" FROM society_login.inbox
                WHERE source='event' AND (id={item.Id} OR position={item.Position})
                """).ToListAsync(ct);
            if (seen.Count > 0)
            {
                if (seen.Count != 1 || seen[0] != digest)
                {
                    return false;
                }

                continue;
            }

            await db.Database.ExecuteSqlAsync($"""
                INSERT INTO society_login.inbox VALUES ('event',{item.Id},{digest},{item.Position})
                """, ct);
            switch (EventPayloads.Read(item))
            {
                case SessionRevokedPayload session:
                    await db.BlockAsync(item.Sub, session.Sid, null, null, ct);
                    break;
                case RevisionPayload security:
                    var revision = item.Type is "AccountDisabled" or "AccountClosed" ? security.Revision + 1 : security.Revision;
                    await db.BlockAsync(item.Sub, null, null, revision, ct);
                    break;
            }
        }

        await tx.CommitAsync(ct);
        return true;
    }

    public async Task<bool> LogoutAsync(Logout logout, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(logout);
        var digest = Convert.ToHexString(SHA256.HashData(JsonSerializer.SerializeToUtf8Bytes(logout, ContractJson.Default.Logout)));
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        await db.Database.ExecuteSqlRawAsync("SELECT singleton FROM society_login.progress FOR UPDATE", ct);
        var seen = await db.Database.SqlQuery<string>($"""
            SELECT digest AS "Value" FROM society_login.inbox WHERE source='logout' AND id={logout.Jti}
            """).SingleOrDefaultAsync(ct);
        if (seen != null)
        {
            return seen == digest;
        }

        await db.Database.ExecuteSqlAsync($"INSERT INTO society_login.inbox VALUES ('logout',{logout.Jti},{digest},NULL)", ct);
        await db.BlockAsync(logout.Sub, logout.Sid, logout.Sid is null ? logout.Iat : null, null, ct);
        await tx.CommitAsync(ct);
        return true;
    }
}
