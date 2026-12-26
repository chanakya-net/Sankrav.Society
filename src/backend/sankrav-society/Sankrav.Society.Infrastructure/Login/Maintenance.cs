using Microsoft.EntityFrameworkCore;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;

namespace Sankrav.Society.Infrastructure.Login;

public sealed class Maintenance(LoginDatabase db)
{
    public async Task CleanAsync(CancellationToken ct)
    {
        await db.Database.ExecuteSqlRawAsync("DELETE FROM society_login.attempts WHERE expires<=now()", ct);
        await db.Database.ExecuteSqlRawAsync("DELETE FROM society_login.sessions WHERE expires<=now()", ct);
    }

    public async Task SendAsync(IProductIdentityClient client, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(client);
        var pending = await db.Database.SqlQueryRaw<Pending>("""
            SELECT s.id AS "Id", s.attempts AS "Attempts", l.subject AS "Subject" FROM society_login.signals s
            JOIN society_login.links l ON l.id=s.link WHERE NOT parked AND due<=now() ORDER BY due LIMIT 20
            """).ToListAsync(ct);
        foreach (var item in pending)
        {
            var claimed = await db.Database.ExecuteSqlAsync($"""
                UPDATE society_login.signals SET due=now()+interval '1 minute' WHERE id={item.Id}
                  AND attempts={item.Attempts} AND NOT parked AND due<=now()
                """, ct);
            if (claimed == 1)
            {
                await DeliverAsync(client, item, ct);
            }
        }
    }

    private async Task DeliverAsync(IProductIdentityClient client, Pending item, CancellationToken ct)
    {
        var delay = Math.Min(3600, 60 << Math.Min(item.Attempts, 6));
        var permanent = false;
        try
        {
            var signal = new Signal(item.Id.ToString("D"), item.Subject, "LinkEstablished");
            var receipt = await client.SignalAsync(signal, ct);
            if (receipt.Committed && receipt.Id == signal.Id)
            {
                await db.Database.ExecuteSqlAsync($"DELETE FROM society_login.signals WHERE id={item.Id}", ct);
                return;
            }
        }
        catch (IdentityClientException ex)
        {
            delay = Math.Max(delay, ex.RetryAfterSeconds ?? 0);
            permanent = ex.StatusCode == 409;
        }

        var seconds = delay + Random.Shared.Next(5);
        await db.Database.ExecuteSqlAsync($"""
            UPDATE society_login.signals SET attempts=attempts+1, parked={permanent} OR attempts>=11,
                due=CASE WHEN {permanent} OR attempts>=11 THEN 'infinity' ELSE now()+make_interval(secs=>{seconds}) END
            WHERE id={item.Id} AND attempts={item.Attempts}
            """, ct);
    }

    public async Task ReconcileAsync(IProductIdentityClient client, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(client);
        var after = await PositionAsync(ct);
        while (!ct.IsCancellationRequested)
        {
            var page = await client.ReadSnapshotAsync(new(after, Profile.PageLimit), ct);
            if (page.Items.Length == 0)
            {
                return;
            }

            await using var tx = await db.Database.BeginTransactionAsync(ct);
            await db.Database.ExecuteSqlRawAsync("SELECT singleton FROM society_login.progress FOR UPDATE", ct);
            if (after != await PositionAsync(ct))
            {
                return;
            }

            foreach (var change in page.Items)
            {
                if (change.RevokedSid != null)
                {
                    await db.BlockAsync(change.Sub, change.RevokedSid, null, null, ct);
                }

                var floor = change.Active ? change.Revision : change.Revision + 1;
                await db.BlockAsync(change.Sub, null, null, floor, ct);
            }

            var position = page.NextKey ?? page.Items[^1].Position;
            await db.Database.ExecuteSqlAsync($"UPDATE society_login.progress SET position={position}", ct);
            await tx.CommitAsync(ct);
            if (page.NextKey is not long next)
            {
                return;
            }

            after = next;
        }
    }

    private Task<long> PositionAsync(CancellationToken ct) =>
        db.Database.SqlQueryRaw<long>("""SELECT position AS "Value" FROM society_login.progress""").SingleAsync(ct);

    private sealed record Pending(Guid Id, int Attempts, string Subject);
}
