using NSubstitute;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class ListCommunityOwnersTests
{
    private static ICommunityStore CreateSut(ListCommunityOwners query, CancellationToken ct)
    {
        var store = Substitute.For<ICommunityStore>();
        store.BeginAsync(ct).Returns(Substitute.For<IAsyncDisposable>());
        store.ScopeSessionAsync(query.SessionHash, query.Id, ct).Returns(true);
        return store;
    }

    [Fact]
    public async Task InvalidSessionStopsBeforeMembershipLookup()
    {
        var ct = TestContext.Current.CancellationToken;
        var query = new ListCommunityOwners("session", Guid.NewGuid());
        var store = CreateSut(query, ct);
        store.ScopeSessionAsync(query.SessionHash, query.Id, ct).Returns(false);
        var result = await ListCommunityOwnersHandler.Handle(query, store, ct);
        Assert.Equal(Errors.Login.Invalid, result.FirstError);
        await store.DidNotReceive().FindAsync(query.Id, ct);
        await store.DidNotReceive().ListOwnersPageAsync(Arg.Any<int>(), Arg.Any<string?>(), Arg.Any<string?>(), ct);
    }

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public async Task OnlyAdministratorsReachContactQuery(bool isMember)
    {
        var ct = TestContext.Current.CancellationToken;
        var query = new ListCommunityOwners("session", Guid.NewGuid());
        var store = CreateSut(query, ct);
        if (isMember)
        {
            store.FindAsync(query.Id, ct).Returns(new Community(query.Id, "Park", ["Owner"], 1));
        }

        var result = await ListCommunityOwnersHandler.Handle(query, store, ct);
        Assert.Equal(isMember ? Errors.Communities.Denied : Errors.Communities.Missing, result.FirstError);
        await store.DidNotReceive().ListOwnersPageAsync(Arg.Any<int>(), Arg.Any<string?>(), Arg.Any<string?>(), ct);
    }

    [Fact]
    public async Task ClampsLimitNormalizesCursorAndRejectsInvalidSearchQuery()
    {
        var ct = TestContext.Current.CancellationToken;
        var tooLong = new ListCommunityOwners("session", Guid.NewGuid(), 25, null, new string('a', 121));
        var store = CreateSut(tooLong, ct);
        var invalid = await ListCommunityOwnersHandler.Handle(tooLong, store, ct);
        Assert.True(invalid.IsError);
        Assert.Equal("Community.InvalidOwners", invalid.FirstError.Code);

        var query = new ListCommunityOwners("session", Guid.NewGuid(), 500, " a-10 ", " rao ");
        store = CreateSut(query, ct);
        store.FindAsync(query.Id, ct).Returns(new Community(query.Id, "Park", [Community.Administrator], 1));
        store.ListOwnersPageAsync(100, "A-10", "rao", ct).Returns(new CommunityOwnersPage(0, 0, [], null));
        var ok = await ListCommunityOwnersHandler.Handle(query, store, ct);
        Assert.False(ok.IsError);
        await store.Received(1).ListOwnersPageAsync(100, "A-10", "rao", ct);
    }

    [Theory]
    [InlineData(0, 0)]
    [InlineData(-1, 25)]
    public async Task ZeroLimitAsksForCountsOnlyAndNegativeUsesTheDefault(int requested, int expected)
    {
        var ct = TestContext.Current.CancellationToken;
        var query = new ListCommunityOwners("session", Guid.NewGuid(), requested);
        var store = CreateSut(query, ct);
        store.FindAsync(query.Id, ct).Returns(new Community(query.Id, "Park", [Community.Administrator], 1));
        await ListCommunityOwnersHandler.Handle(query, store, ct);
        await store.Received(1).ListOwnersPageAsync(expected, null, null, ct);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("rao")]
    public async Task RejectsControlOrOverlengthCursorAndAcceptsBoundaryCursor(string? search)
    {
        var ct = TestContext.Current.CancellationToken;
        foreach (var badCursor in new[] { "A\0B", "\u0007", new string('a', 41) })
        {
            var badQuery = new ListCommunityOwners("session", Guid.NewGuid(), 25, badCursor, search);
            var store = CreateSut(badQuery, ct);
            var invalid = await ListCommunityOwnersHandler.Handle(badQuery, store, ct);
            Assert.True(invalid.IsError);
            Assert.Equal("Community.InvalidOwners", invalid.FirstError.Code);
            Assert.Equal(["after"], Assert.IsType<string[]>(invalid.FirstError.Metadata!["fields"]));
            await store.DidNotReceive().BeginAsync(ct);
        }

        var boundaryRaw = " " + new string('a', 40) + " ";
        var boundaryKey = new string('A', 40);
        var validQuery = new ListCommunityOwners("session", Guid.NewGuid(), 25, boundaryRaw, search);
        var validStore = CreateSut(validQuery, ct);
        validStore.FindAsync(validQuery.Id, ct).Returns(new Community(validQuery.Id, "Park", [Community.Administrator], 1));
        validStore.ListOwnersPageAsync(25, boundaryKey, search, ct).Returns(new CommunityOwnersPage(0, 0, [], null));
        var ok = await ListCommunityOwnersHandler.Handle(validQuery, validStore, ct);
        Assert.False(ok.IsError);
        await validStore.Received(1).ListOwnersPageAsync(25, boundaryKey, search, ct);
    }
}
