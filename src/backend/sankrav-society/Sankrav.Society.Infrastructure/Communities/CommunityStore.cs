using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Infrastructure.Communities;

internal sealed class DirectoryMapping : IEntityTypeConfiguration<Community>
{
    public void Configure(EntityTypeBuilder<Community> builder)
    {
        builder.HasNoKey().ToView("directory", "society");
        builder.Property(x => x.Id).HasColumnName("id");
        builder.Property(x => x.Name).HasColumnName("name");
        builder.Property(x => x.Version).HasColumnName("version");
        builder.Property(x => x.Roles).HasColumnName("roles");
    }
}

public sealed class CommunityStore(LoginDatabase db) : ICommunityStore
{
    // Scope lives in PostgreSQL for this transaction. Delegates never capture a context or actor.
    private static readonly Func<LoginDatabase, IAsyncEnumerable<Community>> DirectoryQuery =
        EF.CompileAsyncQuery<LoginDatabase, Community>(context =>
            context.Set<Community>().OrderBy(x => x.Name).ThenBy(x => x.Id));

    private static readonly Func<LoginDatabase, Guid, CancellationToken, Task<Community?>> DetailQuery =
        EF.CompileAsyncQuery((LoginDatabase context, Guid id, CancellationToken _) =>
            context.Set<Community>().SingleOrDefault(x => x.Id == id));

    public async Task<IAsyncDisposable> BeginAsync(CancellationToken ct) => await db.Database.BeginTransactionAsync(ct);

    public Task CommitAsync(CancellationToken ct) => db.Database.CommitTransactionAsync(ct);

    public async Task<bool> ScopeSessionAsync(string hash, Guid? target, CancellationToken ct) =>
        await db.Database.SqlQuery<bool>($"""
            SELECT set_config('society.actor',link::text,true) IS NOT NULL
                AND set_config('society.target',{target.ToString()},true) IS NOT NULL AS "Value"
            FROM society_login.sessions WHERE hash={hash} AND NOT revoked AND expires>now()
            """).SingleOrDefaultAsync(ct);

    public async Task<bool> LockSessionAsync(string hash, Guid? target, CancellationToken ct) =>
        await db.Database.SqlQuery<bool>($"""
            SELECT set_config('society.actor',link::text,true) IS NOT NULL
                AND set_config('society.target',{target.ToString()},true) IS NOT NULL AS "Value"
            FROM society_login.sessions WHERE hash={hash} AND NOT revoked AND expires>now() FOR SHARE
            """).SingleOrDefaultAsync(ct);

    public Task LockActorAsync(CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync("SELECT id FROM society_login.links WHERE id=society.actor_id() FOR NO KEY UPDATE", ct);

    public Task LockMembershipAndRolesAsync(CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync("""
            SELECT actor FROM society.memberships WHERE community=society.target_id() AND actor=society.actor_id() FOR SHARE;
            SELECT role FROM society.roles WHERE community=society.target_id() AND actor=society.actor_id() ORDER BY role FOR SHARE
            """, ct);

    public Task LockCommunityAsync(CancellationToken ct) =>
        db.Database.ExecuteSqlRawAsync("SELECT id FROM society.communities WHERE id=society.target_id() FOR UPDATE", ct);

    public Task<Receipt?> ReceiptAsync(Guid requestId, CancellationToken ct) =>
        db.Database.SqlQuery<Receipt>($"""
            SELECT community AS "Community", fingerprint AS "Fingerprint" FROM society.receipts
            WHERE actor=society.actor_id() AND request={requestId}
            """).SingleOrDefaultAsync(ct);

    public Task SelectAsync(Guid id, CancellationToken ct) =>
        db.Database.ExecuteSqlAsync($"SELECT set_config('society.target',{id.ToString()},true)", ct);

    public Task<Community[]> ListAsync(CancellationToken ct) =>
        DirectoryQuery(db).ToArrayAsync(ct).AsTask();

    public Task<Community?> FindAsync(Guid id, CancellationToken ct) =>
        DetailQuery(db, id, ct);

    public Task InsertAsync(Guid requestId, Guid id, Registration details, byte[] fingerprint, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(details);
        return db.Database.ExecuteSqlAsync($"""
            INSERT INTO society.receipts(actor,request,community,fingerprint) VALUES (society.actor_id(),{requestId},{id},{fingerprint});
            INSERT INTO society.communities(id,name) VALUES ({id},{details.Name});
            INSERT INTO society.contacts(community,address,state_code,pin_code,phone,email)
                VALUES ({id},{details.Address},{details.StateCode},{details.PinCode},{details.ContactPhone},{details.ContactEmail});
            INSERT INTO society.memberships(community,actor) VALUES ({id},society.actor_id());
            INSERT INTO society.roles(community,actor,role) VALUES ({id},society.actor_id(),{Community.Administrator})
            """, ct);
    }

    public async Task RenameAsync(Guid id, string name, CancellationToken ct)
    {
        if (await db.Database.ExecuteSqlAsync($"UPDATE society.communities SET name={name}, version=version+1 WHERE id={id}", ct) != 1)
        {
            throw new DbUpdateConcurrencyException();
        }
    }
}
