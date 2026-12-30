using Microsoft.EntityFrameworkCore;
using Npgsql;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Infrastructure.Communities;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Integration.Tests;

public sealed class CommunityIsolationTests(DatabaseFixture fixture) : IClassFixture<DatabaseFixture>
{
    private static readonly Registration Input = new("Park", "Road", "IN-TG", "500001", "+919876543210", "a@example.org");
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private LoginDatabase CreateSut()
    {
        var settings = new NpgsqlConnectionStringBuilder(fixture.Runtime) { MaxPoolSize = 1, NoResetOnClose = true };
        return new LoginDatabase(new DbContextOptionsBuilder<LoginDatabase>().UseNpgsql(settings.ConnectionString).Options);
    }

    private async Task<string> SessionAsync()
    {
        var actor = Guid.NewGuid();
        var hash = Guid.NewGuid().ToString();
        await using var db = fixture.Database();
        await db.Database.ExecuteSqlAsync($"""
            INSERT INTO society_login.links(id,issuer,subject) VALUES ({actor},'test',{hash});
            INSERT INTO society_login.sessions VALUES ({hash},{actor},'test',1,1,now(),now()+interval '1 hour',false)
            """, Ct);
        return hash;
    }

    [Fact]
    public async Task RegisterScopeClearsOnPooledConnectionWithoutDriverReset()
    {
        var hash = await SessionAsync();
        var other = await SessionAsync();
        await using var db = CreateSut();
        var store = new CommunityStore(db);
        var row = new OwnerRow("101", "Rao", "+919876543210");
        var create = new CreateCommunity(hash, Guid.NewGuid(), Input, [row]);
        var first = await CommunityHandler.Handle(create, store, Ct);
        var nextCreate = create with { SessionHash = other, Owners = [row with { OwnerName = "Dev" }] };
        var second = await CommunityHandler.Handle(nextCreate, store, Ct);
        var query = new ListCommunityOwners(hash, first.Value.Id);
        var own = await ListCommunityOwnersHandler.Handle(query, store, Ct);
        Assert.Equal("Rao", Assert.Single(own.Value.Items).OwnerName);
        Assert.Empty((await store.ListOwnersPageAsync(25, null, null, Ct)).Items);
        var denied = await ListCommunityOwnersHandler.Handle(query with { SessionHash = other }, store, Ct);
        Assert.True(denied.IsError);
        Assert.Empty((await store.ListOwnersPageAsync(25, null, null, Ct)).Items);
        var next = new ListCommunityOwners(other, second.Value.Id);
        var register = await ListCommunityOwnersHandler.Handle(next, store, Ct);
        Assert.Equal("Dev", Assert.Single(register.Value.Items).OwnerName);
        Assert.Empty((await store.ListOwnersPageAsync(25, null, null, Ct)).Items);
    }

    [Fact]
    public async Task RevocationBetweenVerificationAndTransactionStopsEveryOperation()
    {
        var hash = await SessionAsync();
        await using var db = CreateSut();
        await db.Database.ExecuteSqlAsync($"UPDATE society_login.sessions SET revoked=true WHERE hash={hash}", Ct);
        var store = new CommunityStore(db);
        var id = Guid.NewGuid();
        Assert.True((await CommunityHandler.Handle(new ListCommunities(hash), store, Ct)).IsError);
        Assert.True((await CommunityHandler.Handle(new GetCommunity(hash, id), store, Ct)).IsError);
        Assert.True((await CommunityHandler.Handle(new CreateCommunity(hash, id, Input), store, Ct)).IsError);
        Assert.True((await CommunityHandler.Handle(new RenameCommunity(hash, id, "New", 1), store, Ct)).IsError);
    }

    [Fact]
    public async Task PoolReuseHasNoScopeEvenWithoutDriverReset()
    {
        var hash = await SessionAsync();
        await using var db = CreateSut();
        var store = new CommunityStore(db);
        var result = await CommunityHandler.Handle(new CreateCommunity(hash, Guid.NewGuid(), Input), store, Ct);
        Assert.Empty(await store.ListAsync(Ct));
        await using (var tx = await store.BeginAsync(Ct))
        {
            Assert.True(await store.ScopeSessionAsync(hash, result.Value.Id, Ct));
            Assert.Single(await store.ListAsync(Ct));
            using var stop = new CancellationTokenSource();
            await stop.CancelAsync();
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() => store.ListAsync(stop.Token));
        }
        Assert.Empty(await store.ListAsync(Ct));
        await using (var tx = await store.BeginAsync(Ct))
        {
            Assert.True(await store.LockSessionAsync(await SessionAsync(), result.Value.Id, Ct));
            Assert.Empty(await store.ListAsync(Ct));
            Assert.False(await store.RenameAsync(result.Value.Id, "Wrong", Ct));
            var error = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(
                "INSERT INTO society.memberships VALUES (society.target_id(),society.actor_id())", Ct));
            Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
        }
        Assert.Empty(await store.ListAsync(Ct));
    }

    [Fact]
    public async Task RuntimeCanUpdateOnlyMaintenanceForItsTargetCommunity()
    {
        var hash = await SessionAsync();
        await using var db = CreateSut();
        var store = new CommunityStore(db);
        var row = new OwnerRow("101", "Rao", "+919876543210");
        var create = new CreateCommunity(hash, Guid.NewGuid(), Input, [row]);
        var own = await CommunityHandler.Handle(create, store, Ct);
        await CommunityHandler.Handle(create with { SessionHash = await SessionAsync() }, store, Ct);
        Assert.Equal(0, await db.Database.ExecuteSqlRawAsync("UPDATE society.units SET monthly_maintenance=1", Ct));
        await using var tx = await store.BeginAsync(Ct);
        Assert.True(await store.LockSessionAsync(hash, own.Value.Id, Ct));
        Assert.Equal(1, await db.Database.ExecuteSqlRawAsync("UPDATE society.units SET monthly_maintenance=1", Ct));
        var error = await Assert.ThrowsAsync<PostgresException>(() =>
            db.Database.ExecuteSqlRawAsync("UPDATE society.units SET number='102'", Ct));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    [Fact]
    public async Task OriginalCreatorCannotRestoreRevokedAccessWithAnOldReceipt()
    {
        var hash = await SessionAsync();
        await using var db = CreateSut();
        var store = new CommunityStore(db);
        var created = await CommunityHandler.Handle(new CreateCommunity(hash, Guid.NewGuid(), Input), store, Ct);
        await using var owner = fixture.Database();
        await owner.Database.ExecuteSqlAsync($"DELETE FROM society.roles WHERE community={created.Value.Id}", Ct);
        await using var tx = await store.BeginAsync(Ct);
        Assert.True(await store.LockSessionAsync(hash, created.Value.Id, Ct));
        var error = await Assert.ThrowsAsync<PostgresException>(() => db.Database.ExecuteSqlRawAsync(
            "INSERT INTO society.roles VALUES (society.target_id(),society.actor_id(),'Administrator')", Ct));
        Assert.Equal(PostgresErrorCodes.InsufficientPrivilege, error.SqlState);
    }

    [Fact]
    public async Task FailedContactInsertRollsBackReceiptAndCommunity()
    {
        var hash = await SessionAsync();
        var request = Guid.NewGuid();
        await using var db = CreateSut();
        var store = new CommunityStore(db);
        var invalid = new CreateCommunity(hash, request, Input with { PinCode = "invalid" });
        await Assert.ThrowsAsync<PostgresException>(() => CommunityHandler.Handle(invalid, store, Ct));
        Assert.Empty((await CommunityHandler.Handle(new ListCommunities(hash), store, Ct)).Value);
        var retry = await CommunityHandler.Handle(invalid with { Details = Input }, store, Ct);
        Assert.True(retry.Value.CanRename);
    }
}
