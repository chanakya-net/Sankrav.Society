using Microsoft.EntityFrameworkCore;

namespace Sankrav.Society.Infrastructure.Login;

// Explicit SQL keeps conditional writes atomic across API replicas.
public sealed class LoginDatabase(DbContextOptions<LoginDatabase> options) : DbContext(options)
{
    protected override void OnModelCreating(ModelBuilder modelBuilder)
    {
        ArgumentNullException.ThrowIfNull(modelBuilder);
        modelBuilder.ApplyConfiguration(new Communities.DirectoryMapping());
    }

    internal async Task BlockAsync(string? sub, string? sid, long? through, long? below, CancellationToken ct)
    {
        await Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.blocks AS b(subject,sid,through_time,below_revision)
            VALUES ({sub},{sid},{through},{below})
            ON CONFLICT (subject,sid) DO UPDATE SET
                through_time=GREATEST(b.through_time,EXCLUDED.through_time),
                below_revision=GREATEST(b.below_revision,EXCLUDED.below_revision)
            """, ct);
        await Database.ExecuteSqlAsync($"""
            UPDATE society_login.sessions s SET revoked=true FROM society_login.links l
            WHERE l.id=s.link AND NOT s.revoked AND ({sub}::text IS NULL OR l.subject={sub})
            AND ({sid}::text IS NULL OR s.sid={sid}) AND ({through}::bigint IS NULL OR s.auth_time<={through})
            AND ({below}::bigint IS NULL OR s.revision<{below})
            """, ct);
    }
}
