using NSubstitute;
using Sankrav.Society.Application.Common.Errors;
using Sankrav.Society.Application.Features.Communities;
using Sankrav.Society.Domain;

namespace Sankrav.Society.Application.Unit.Tests;

public sealed class RenameTests
{
    private static ICommunityStore CreateSut(Guid id, CancellationToken ct)
    {
        var store = Substitute.For<ICommunityStore>();
        store.BeginAsync(ct).Returns(Substitute.For<IAsyncDisposable>());
        store.LockSessionAsync("session", id, ct).Returns(true);
        store.FindAsync(id, ct).Returns(new Community(id, "Original", [Community.Administrator], 1));
        return store;
    }

    [Fact]
    public async Task FilteredUpdateReportsConflictWithoutCommitting()
    {
        var ct = TestContext.Current.CancellationToken;
        var id = Guid.NewGuid();
        var store = CreateSut(id, ct);
        store.RenameAsync(id, "New", ct).Returns(false);
        var result = await CommunityHandler.Handle(new RenameCommunity("session", id, "New", 1), store, ct);
        Assert.Equal(Errors.Communities.Stale, result.FirstError);
        await store.DidNotReceive().CommitAsync(ct);
    }
}
