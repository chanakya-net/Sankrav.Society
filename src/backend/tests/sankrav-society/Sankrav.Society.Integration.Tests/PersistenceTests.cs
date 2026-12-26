using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using NSubstitute;
using Sankrav.Identity.Client;
using Sankrav.Identity.Contracts;
using Sankrav.Society.Application.Features.Login;
using Sankrav.Society.Infrastructure.Login;

namespace Sankrav.Society.Integration.Tests;

public sealed class PersistenceTests(DatabaseFixture fixture) : IClassFixture<DatabaseFixture>
{
    private static readonly DateTimeOffset Now = DateTimeOffset.UtcNow;
    private static readonly VerifiedSession Valid = new(Now, Now.AddHours(1));
    private static readonly CancellationToken Ct = CancellationToken.None;
    private static Evidence User(string name) => new(LoginFixture.Issuer, name, "sid-" + name, 1, Now.ToUnixTimeSeconds());
    private static Delivery Events(params LifecycleEvent[] events) => new(LoginFixture.Issuer, "society", 1, 2, events);
    private static LifecycleEvent Event(int id, string type, object payload) =>
        new(id.ToString(System.Globalization.CultureInfo.InvariantCulture), id, 1, "alice", type, 1,
            JsonSerializer.SerializeToElement(payload));

    [Fact]
    public async Task ConcurrentFirstLoginCreatesOneLinkAndDurableSignal()
    {
        await using var first = fixture.Database();
        await using var second = fixture.Database();
        var a = new SessionStore(first);
        var b = new SessionStore(second);
        await Task.WhenAll(a.OpenAsync(new(User("bob"), "one"), Valid, Ct), b.OpenAsync(new(User("bob"), "two"), Valid, Ct));
        Assert.Equal(User("bob"), await a.FindAsync("one", Ct));
        Assert.Equal(User("bob"), await b.FindAsync("two", Ct));
        await Assert.ThrowsAsync<Npgsql.PostgresException>(() => a.OpenAsync(new(User("rollback"), "one"), Valid, Ct));
        var links = await first.Database.SqlQueryRaw<string>("SELECT subject FROM society_login.links").ToListAsync();
        Assert.DoesNotContain("rollback", links);
        Assert.Single(links, x => x == "bob");
        var product = Substitute.For<IProductIdentityClient>();
        var sent = new List<Signal>();
        product.SignalAsync(Arg.Any<Signal>(), Ct).Returns(call =>
        {
            var signal = call.Arg<Signal>();
            sent.Add(signal);
            return new Receipt(signal.Id, false);
        });
        await new Maintenance(first).SendAsync(product, Ct);
        var queued = Assert.Single(sent, item => item.Sub == "bob");
        await second.Database.ExecuteSqlRawAsync("UPDATE society_login.signals SET due=now(),attempts=10");
        product.SignalAsync(Arg.Any<Signal>(), Ct).Returns(Task.FromException<Receipt>(
            new IdentityClientException("unavailable", 503) { RetryAfterSeconds = 300 }));
        await new Maintenance(second).SendAsync(product, Ct);
        Assert.True(await first.Database.SqlQueryRaw<bool>("""
            SELECT due>now()+interval '290 seconds' AS "Value" FROM society_login.signals s
            JOIN society_login.links l ON l.id=s.link WHERE l.subject='bob'
            """).SingleAsync(Ct));
        await first.Database.ExecuteSqlRawAsync("UPDATE society_login.signals SET due=now()");
        await new Maintenance(first).SendAsync(product, Ct);
        await new Maintenance(second).SendAsync(product, Ct);
        Assert.True(await first.Database.SqlQueryRaw<bool>("""
            SELECT parked AND attempts=12 AS "Value" FROM society_login.signals s
            JOIN society_login.links l ON l.id=s.link WHERE l.subject='bob'
            """).SingleAsync(Ct));
        await second.Database.ExecuteSqlRawAsync("UPDATE society_login.signals SET attempts=0,parked=false,due=now()");
        product.SignalAsync(Arg.Any<Signal>(), Ct).Returns(call => new Receipt(call.Arg<Signal>().Id, true));
        await new Maintenance(second).SendAsync(product, Ct);
        await product.Received(4).SignalAsync(queued, Ct);
    }

    [Fact]
    public async Task InboxRejectsConflictingReplaysAndRollsBackBatch()
    {
        await using var db = fixture.Database();
        var store = new SessionStore(db);
        var inbox = new AccountInbox(db);
        var user = User("alice");
        Assert.True(await store.OpenAsync(new(user, "alice1"), Valid, Ct));
        var revoked = Event(1, "SessionRevoked", new { sid = user.Sid });
        Assert.True(await inbox.CommitAsync(Events(revoked), Ct));
        Assert.Null(await store.FindAsync("alice1", Ct));
        Assert.False(await store.OpenAsync(new(user, "alice2"), Valid, Ct));
        Assert.True(await inbox.CommitAsync(Events(revoked), Ct));
        var disabled = Event(2, "AccountDisabled", new { revision = 1 });
        Assert.False(await inbox.CommitAsync(Events(disabled, revoked with { OccurredAt = 2 }), Ct));
        Assert.True(await store.OpenAsync(new(user with { Sid = "new" }, "alice3"), Valid, Ct));
        Assert.True(await inbox.CommitAsync(Events(Event(7, "ProfileChanged", new { profileVersion = 2 })), Ct));
        Assert.False(await inbox.CommitAsync(Events(revoked with { Position = 7 }), Ct));
        Assert.True(await inbox.CommitAsync(Events(disabled, Event(3, "AccountClosed", new { revision = 2 }),
            Event(4, "SecurityRevisionChanged", new { revision = 3 }), Event(5, "ProfileChanged", new { profileVersion = 1 })), Ct));
        Assert.Null(await store.FindAsync("alice3", Ct));
        Assert.False(await store.OpenAsync(new(user with { Sid = "other" }, "alice4"), Valid, Ct));
        Assert.True(await store.OpenAsync(new(user with { Sid = "other", Revision = 3 }, "alice5"), Valid, Ct));
    }

    [Fact]
    public async Task LogoutBeforeOrDuringCompletionBlocksOnlyAffectedBindings()
    {
        await using var db = fixture.Database();
        await using var other = fixture.Database();
        var inbox = new AccountInbox(db);
        var store = new SessionStore(other);
        var user = User("carol");
        var logout = new Logout(LoginFixture.Issuer, "web", user.AuthTime, 2, "one", [], null, user.Sid);
        await Task.WhenAll(inbox.LogoutAsync(logout, Ct), store.OpenAsync(new(user, "racing"), Valid, Ct));
        Assert.Null(await store.FindAsync("racing", Ct));
        Assert.True(await inbox.LogoutAsync(logout, Ct));
        Assert.False(await inbox.LogoutAsync(logout with { Sid = "conflict" }, Ct));
        Assert.False(await store.OpenAsync(new(user, "blocked"), Valid, Ct));
        Assert.True(await inbox.LogoutAsync(logout with { Jti = "two", Sub = user.Subject, Sid = null }, Ct));
        Assert.False(await store.OpenAsync(new(user with { Sid = "other" }, "old"), Valid, Ct));
        Assert.True(await store.OpenAsync(new(user with { Sid = "other", AuthTime = user.AuthTime + 1 }, "fresh"), Valid, Ct));
    }

    [Fact]
    public async Task MissedEventsAreAppliedOnceAcrossReplicas()
    {
        await using var db = fixture.Database();
        await using var other = fixture.Database();
        var work = new Maintenance(db);
        var store = new SessionStore(other);
        var client = Substitute.For<IProductIdentityClient>();
        var user = User("dan");
        Assert.True(await store.OpenAsync(new(user, "stale"), Valid, Ct));
        var page = new Snapshot([new(1, "dan", 1, true, 1, user.Sid), new(2, "eva", 1, false, 1)], 2);
        client.ReadSnapshotAsync(new(0, Profile.PageLimit), Ct).Returns(page);
        client.ReadSnapshotAsync(new(2, Profile.PageLimit), Ct).Returns(new Snapshot([new(3, "fred", 2, true, 1)]));
        client.ReadSnapshotAsync(new(3, Profile.PageLimit), Ct).Returns(new Snapshot([]));
        await Task.WhenAll(work.ReconcileAsync(client, Ct), new Maintenance(other).ReconcileAsync(client, Ct));
        await client.Received().ReadSnapshotAsync(new(2, Profile.PageLimit), Ct);
        await work.ReconcileAsync(client, Ct);
        Assert.Null(await store.FindAsync("stale", Ct));
        Assert.False(await store.OpenAsync(new(User("eva"), "eva"), Valid, Ct));
    }

    [Fact]
    public async Task AttemptsAreBoundToOneUseAndCanBeCancelled()
    {
        await using var db = fixture.Database();
        var store = new Attempts(db);
        await store.CreateAsync("a", "opaque", Now.AddMinutes(1), Ct);
        Assert.Null(await store.TakeAsync("a", Now, Ct));
        Assert.Equal("opaque", await store.ClaimAsync("a", Now, Ct));
        Assert.Null(await store.ClaimAsync("a", Now, Ct));
        Assert.False(await store.StageAsync("a", "proof", Now.AddHours(1), Ct));
        Assert.True(await store.StageAsync("a", "proof", Now.AddSeconds(10), Ct));
        await store.CancelAsync("a", Ct);
        Assert.Null(await store.TakeAsync("a", Now, Ct));
        await store.CreateAsync("b", "opaque", Now.AddMinutes(-1), Ct);
        Assert.Null(await store.ClaimAsync("b", Now, Ct));
    }
}
